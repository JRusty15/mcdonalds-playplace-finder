import math
import requests
import logging
from sqlalchemy.orm import Session
import models

logger = logging.getLogger(__name__)

def haversine_distance(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    R = 3958.8 # miles
    dlat = math.radians(lat2 - lat1)
    dlon = math.radians(lon2 - lon1)
    a = math.sin(dlat/2)**2 + math.cos(math.radians(lat1)) * math.cos(math.radians(lat2)) * math.sin(dlon/2)**2
    c = 2 * math.atan2(math.sqrt(a), math.sqrt(1-a))
    return R * c

def fetch_mcdonalds_locations(lat: float, lng: float, radius_miles: float) -> list:
    radius_km = int(radius_miles * 1.60934)
    radius_km = max(10, min(80, radius_km))
    url = f"https://www.mcdonalds.com/googleappsv2/geolocation?latitude={lat}&longitude={lng}&radius={radius_km}&maxResults=100&country=us&language=en-us"
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    }
    try:
        response = requests.get(url, headers=headers, timeout=10)
        if response.status_code == 200:
            return response.json().get("features", [])
    except Exception as e:
        logger.error(f"Error fetching McDonald's locator: {e}")
    return []

def fetch_osm_locations(lat: float, lng: float, radius_miles: float) -> list:
    radius_meters = int(radius_miles * 1609.34)
    radius_meters = min(50000, radius_meters)
    query = f"""
    [out:json][timeout:15];
    (
      node["amenity"="fast_food"]["name"~"McDonald's",i](around:{radius_meters},{lat},{lng});
      way["amenity"="fast_food"]["name"~"McDonald's",i](around:{radius_meters},{lat},{lng});
    );
    out center;
    """
    url = "https://overpass-api.de/api/interpreter"
    try:
        response = requests.post(url, data=query, timeout=15)
        if response.status_code == 200:
            return response.json().get("elements", [])
    except Exception as e:
        logger.error(f"Error fetching OSM locator: {e}")
    return []

def merge_and_cache(db: Session, mcd_list: list, osm_list: list) -> list:
    processed_locations = []
    
    for feature in mcd_list:
        geometry = feature.get("geometry", {})
        coords = geometry.get("coordinates", [])
        if len(coords) < 2:
            continue
        lng = float(coords[0])
        lat = float(coords[1])
        
        prop = feature.get("properties", {})
        mcd_id = str(prop.get("id"))
        if not mcd_id:
            continue
            
        has_playplace = False
        filter_type = prop.get("filterType", [])
        if any(term in str(filter_type).lower() for term in ["playplace", "playground", "play area"]):
            has_playplace = True
        elif prop.get("indoorPlayGround") == "1" or prop.get("outDoorPlayGround") == "1":
            has_playplace = True
            
        addr1 = prop.get("addressLine1", "")
        custom_addr = prop.get("customAddress", "")
        if addr1 and custom_addr:
            full_address = f"{addr1}, {custom_addr}"
        else:
            full_address = addr1 or custom_addr or "McDonald's Store"
            
        phone = prop.get("telephone", None)
        if phone == "" or phone == "None":
            phone = None
            
        name = "McDonald's"
        long_desc = prop.get("longDescription")
        if long_desc:
            name = f"McDonald's - {long_desc.title()}"
            
        # Find OSM match nearby (< 0.1 miles)
        osm_match = None
        for osm in osm_list:
            o_lat = float(osm.get("lat") or osm.get("center", {}).get("lat", 0))
            o_lon = float(osm.get("lon") or osm.get("center", {}).get("lon", 0))
            if haversine_distance(lat, lng, o_lat, o_lon) < 0.1:
                osm_match = osm
                break
                
        osm_has_playplace = False
        if osm_match:
            tags = osm_match.get("tags", {})
            for k, v in tags.items():
                if "playground" in k or "playplace" in k:
                    if v in ["yes", "indoor", "outdoor", "yes_indoor", "yes_outdoor"]:
                        osm_has_playplace = True
                        break
                        
        db_loc = db.query(models.Location).filter(models.Location.id == mcd_id).first()
        if not db_loc:
            db_loc = models.Location(
                id=mcd_id,
                name=name,
                address=full_address,
                phone=phone,
                latitude=lat,
                longitude=lng,
                mcd_has_playplace=has_playplace,
                osm_has_playplace=osm_has_playplace
            )
            db.add(db_loc)
        else:
            db_loc.name = name
            db_loc.address = full_address
            db_loc.phone = phone
            db_loc.latitude = lat
            db_loc.longitude = lng
            db_loc.mcd_has_playplace = has_playplace
            if osm_match:
                db_loc.osm_has_playplace = osm_has_playplace
                
        processed_locations.append(db_loc)
        
    for osm in osm_list:
        o_lat = float(osm.get("lat") or osm.get("center", {}).get("lat", 0))
        o_lon = float(osm.get("lon") or osm.get("center", {}).get("lon", 0))
        if o_lat == 0 or o_lon == 0:
            continue
            
        matched = False
        for pl in processed_locations:
            if haversine_distance(pl.latitude, pl.longitude, o_lat, o_lon) < 0.1:
                matched = True
                break
        if matched:
            continue
            
        osm_id = f"osm_{osm.get('id')}"
        tags = osm.get("tags", {})
        osm_has_playplace = False
        for k, v in tags.items():
            if "playground" in k or "playplace" in k:
                if v in ["yes", "indoor", "outdoor"]:
                    osm_has_playplace = True
                    break
                    
        db_loc = db.query(models.Location).filter(models.Location.id == osm_id).first()
        if not db_loc:
            db_loc = models.Location(
                id=osm_id,
                name=tags.get("name", "McDonald's"),
                address=tags.get("addr:street", "OpenStreetMap Location"),
                phone=tags.get("phone", None),
                latitude=o_lat,
                longitude=o_lon,
                mcd_has_playplace=False,
                osm_has_playplace=osm_has_playplace
            )
            db.add(db_loc)
        else:
            db_loc.osm_has_playplace = osm_has_playplace
            
        processed_locations.append(db_loc)
        
    try:
        db.commit()
    except Exception as e:
        db.rollback()
        logger.error(f"DB cache commit failed: {e}")
        
    return processed_locations

def get_osrm_route(start_lat: float, start_lng: float, end_lat: float, end_lng: float) -> list:
    url = f"http://router.project-osrm.org/route/v1/driving/{start_lng},{start_lat};{end_lng},{end_lat}?overview=full&geometries=geojson"
    try:
        response = requests.get(url, timeout=10)
        if response.status_code == 200:
            routes = response.json().get("routes", [])
            if routes:
                return routes[0].get("geometry", {}).get("coordinates", [])
    except Exception as e:
        logger.error(f"Error calling OSRM API: {e}")
    return []

def find_playplaces_along_route(db: Session, route_coords: list, radius_miles: float) -> list:
    if not route_coords:
        return []
        
    # Sample route points every 25 miles to seed local DB cache
    fetch_points = []
    accumulated_dist = 0.0
    last_p = route_coords[0]
    fetch_points.append(last_p)
    
    for p in route_coords[1:]:
        d = haversine_distance(last_p[1], last_p[0], p[1], p[0])
        accumulated_dist += d
        last_p = p
        if accumulated_dist >= 25.0:
            fetch_points.append(p)
            accumulated_dist = 0.0
            
    if route_coords[-1] not in fetch_points:
        fetch_points.append(route_coords[-1])
        
    for fp in fetch_points:
        try:
            mcd = fetch_mcdonalds_locations(fp[1], fp[0], 30.0)
            osm = fetch_osm_locations(fp[1], fp[0], 30.0)
            merge_and_cache(db, mcd, osm)
        except Exception as e:
            logger.error(f"Route intermediate fetch failed: {e}")
            
    # Load and filter candidates from DB
    lats = [c[1] for c in route_coords]
    lngs = [c[0] for c in route_coords]
    min_lat, max_lat = min(lats) - (radius_miles/69.0), max(lats) + (radius_miles/69.0)
    min_lng, max_lng = min(lngs) - (radius_miles/50.0), max(lngs) + (radius_miles/50.0)
    
    candidates = db.query(models.Location).filter(
        models.Location.latitude >= min_lat,
        models.Location.latitude <= max_lat,
        models.Location.longitude >= min_lng,
        models.Location.longitude <= max_lng
    ).all()
    
    matching_stores = []
    step = 1 if len(route_coords) < 100 else (len(route_coords) // 100)
    sampled_route = route_coords[::step]
    if route_coords[-1] not in sampled_route:
        sampled_route.append(route_coords[-1])
        
    for store in candidates:
        min_d = float('inf')
        for rp in sampled_route:
            d = haversine_distance(store.latitude, store.longitude, rp[1], rp[0])
            if d < min_d:
                min_d = d
            if min_d <= radius_miles:
                break
                
        if min_d <= radius_miles:
            store.distance_to_route = round(min_d, 2)
            matching_stores.append(store)
            
    return matching_stores
