import os
import math
import logging
from typing import List, Optional
from fastapi import FastAPI, Depends, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from sqlalchemy.orm import Session
from pydantic import BaseModel, Field
from datetime import datetime

import database
import models
import services

# Configure logging format and level
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s"
)
logger = logging.getLogger(__name__)

logger.info("Initializing database schemas...")
try:
    models.Base.metadata.create_all(bind=database.engine)
    logger.info("Database schemas initialized successfully.")
except Exception as e:
    logger.critical(f"Critical failure initializing database tables: {e}", exc_info=True)

app = FastAPI(title="McDonald's Playplace Finder API")

# Enable CORS
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

class ReviewCreate(BaseModel):
    author: Optional[str] = "Anonymous Parent"
    rating: int = Field(..., ge=1, le=5)
    cleanliness: int = Field(..., ge=1, le=5)
    size_rating: int = Field(..., ge=1, le=5)
    has_playplace: bool
    comment: str

class ReviewResponse(BaseModel):
    id: int
    location_id: str
    author: str
    rating: int
    cleanliness: int
    size_rating: int
    has_playplace: bool
    comment: str
    created_at: datetime

    class Config:
        from_attributes = True

class LocationResponse(BaseModel):
    id: str
    name: str
    address: str
    phone: Optional[str] = None
    latitude: float
    longitude: float
    mcd_has_playplace: bool
    osm_has_playplace: bool
    playplace_hours: Optional[str] = None
    playplace_type: Optional[str] = None
    confidence_score: int
    distance: Optional[float] = None
    distance_to_route: Optional[float] = None
    reviews: List[ReviewResponse] = []

    class Config:
        from_attributes = True

def calculate_confidence_score(loc: models.Location, reviews: list) -> int:
    # If there are user confirmations in the system, they lock the confidence score
    if reviews:
        yes_votes = sum(1 for r in reviews if r.has_playplace)
        no_votes = sum(1 for r in reviews if not r.has_playplace)
        
        # If user confirmations of PlayPlace exceed reports of closure/absence, lock to 100% (User Verified!)
        if yes_votes > no_votes:
            return 100
        elif no_votes > yes_votes:
            return 0 # Lock to 0% reported absence/closed
            
    # Default weighting if no reviews are available:
    score = 0
    if loc.mcd_has_playplace:
        score += 80 # Weighted much higher (official data starts as high confidence)
    if loc.osm_has_playplace:
        score += 20 # Weighted slightly lower as fallback
        
    return max(0, min(100, score))

@app.get("/api/locations", response_model=List[LocationResponse])
def get_locations(
    lat: float,
    lng: float,
    radius: float = Query(25.0, description="Radius in miles"),
    db: Session = Depends(database.get_db)
):
    logger.info(f"--- Nearby Search Triggered --- lat={lat}, lng={lng}, radius={radius} miles")
    
    # Trigger background fetches
    try:
        logger.info(f"Dispatching API requests for geographic region: lat={lat}, lng={lng}, radius={radius} miles")
        mcd = services.fetch_mcdonalds_locations(lat, lng, radius)
        logger.info(f"McDonald's Store Locator API returned {len(mcd)} raw locations.")
        
        osm = services.fetch_osm_locations(lat, lng, radius)
        logger.info(f"OpenStreetMap Overpass API returned {len(osm)} elements.")
        
        merged = services.merge_and_cache(db, mcd, osm)
        logger.info(f"Merged and stored/updated {len(merged)} unique records in SQLite cache.")
    except Exception as e:
        logger.error(f"Error executing on-the-fly fetch and merge pipeline: {e}", exc_info=True)
        
    # Query matching records
    # Broad bounding box to be db index friendly
    lat_delta = radius / 69.0
    lng_delta = radius / (69.0 * math.cos(math.radians(lat)))
    
    logger.info(f"Querying local cache using bounding box: lat=[{lat - lat_delta} to {lat + lat_delta}], lng=[{lng - lng_delta} to {lng + lng_delta}]")
    candidates = db.query(models.Location).filter(
        models.Location.latitude >= lat - lat_delta,
        models.Location.latitude <= lat + lat_delta,
        models.Location.longitude >= lng - lng_delta,
        models.Location.longitude <= lng + lng_delta
    ).all()
    
    logger.info(f"Cache retrieved {len(candidates)} candidates within bounding box. Computing exact Haversine distances...")
    
    results = []
    for loc in candidates:
        d = services.haversine_distance(lat, lng, loc.latitude, loc.longitude)
        if d <= radius:
            reviews_list = db.query(models.Review).filter(models.Review.location_id == loc.id).all()
            conf = calculate_confidence_score(loc, reviews_list)
            res_reviews = [ReviewResponse.from_orm(r) for r in reviews_list]
            
            res_loc = LocationResponse(
                id=loc.id,
                name=loc.name,
                address=loc.address,
                phone=loc.phone,
                latitude=loc.latitude,
                longitude=loc.longitude,
                mcd_has_playplace=loc.mcd_has_playplace,
                osm_has_playplace=loc.osm_has_playplace,
                playplace_hours=loc.playplace_hours,
                playplace_type=loc.playplace_type,
                confidence_score=conf,
                distance=round(d, 2),
                reviews=res_reviews
            )
            results.append(res_loc)
            
    logger.info(f"Found {len(results)} locations within Haversine radius of {radius} miles. Sorting by proximity.")
    results.sort(key=lambda x: x.distance or 0)
    return results

class RouteRequest(BaseModel):
    start_lat: float
    start_lng: float
    end_lat: float
    end_lng: float
    radius_miles: float = 5.0

class RouteResponse(BaseModel):
    route_geometry: List[List[float]]
    locations: List[LocationResponse]

@app.post("/api/locations/route", response_model=RouteResponse)
def get_locations_along_route(req: RouteRequest, db: Session = Depends(database.get_db)):
    logger.info(f"--- Route Search Triggered --- From ({req.start_lat}, {req.start_lng}) to ({req.end_lat}, {req.end_lng}) with search radius={req.radius_miles} miles")
    
    coords = services.get_osrm_route(req.start_lat, req.start_lng, req.end_lat, req.end_lng)
    if not coords:
        logger.warning("OSRM was unable to compute a driving route for the provided coordinates.")
        raise HTTPException(status_code=400, detail="Could not calculate driving route between coordinates.")
        
    logger.info(f"OSRM returned route containing {len(coords)} coordinates. Performing spatial playplace indexing...")
    matching_stores = services.find_playplaces_along_route(db, coords, req.radius_miles)
    logger.info(f"Found {len(matching_stores)} playplaces within {req.radius_miles} miles of the route polyline.")
    
    results = []
    for loc in matching_stores:
        reviews_list = db.query(models.Review).filter(models.Review.location_id == loc.id).all()
        conf = calculate_confidence_score(loc, reviews_list)
        res_reviews = [ReviewResponse.from_orm(r) for r in reviews_list]
        
        res_loc = LocationResponse(
            id=loc.id,
            name=loc.name,
            address=loc.address,
            phone=loc.phone,
            latitude=loc.latitude,
            longitude=loc.longitude,
            mcd_has_playplace=loc.mcd_has_playplace,
            osm_has_playplace=loc.osm_has_playplace,
            playplace_hours=loc.playplace_hours,
            playplace_type=loc.playplace_type,
            confidence_score=conf,
            distance_to_route=getattr(loc, 'distance_to_route', None),
            reviews=res_reviews
        )
        results.append(res_loc)
        
    results.sort(key=lambda x: x.distance_to_route or 0)
    return RouteResponse(route_geometry=coords, locations=results)

@app.post("/api/locations/{location_id}/reviews", response_model=ReviewResponse)
def create_review(location_id: str, rev: ReviewCreate, db: Session = Depends(database.get_db)):
    logger.info(f"--- Review Submission --- Location={location_id}, Author='{rev.author}', Playplace={rev.has_playplace}")
    
    loc = db.query(models.Location).filter(models.Location.id == location_id).first()
    if not loc:
        logger.error(f"Cannot submit review: Location {location_id} does not exist in local SQLite cache.")
        raise HTTPException(status_code=404, detail="Location not found in database. Search first to cache it.")
        
    new_review = models.Review(
        location_id=location_id,
        author=rev.author,
        rating=rev.rating,
        cleanliness=rev.cleanliness,
        size_rating=rev.size_rating,
        has_playplace=rev.has_playplace,
        comment=rev.comment
    )
    db.add(new_review)
    
    try:
        db.commit()
        db.refresh(new_review)
        logger.info(f"Review added successfully. ID={new_review.id}. Local DB transaction committed.")
    except Exception as e:
        db.rollback()
        logger.error(f"Database commit failed during review insertion: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail=f"Database commit failed: {e}")
        
    return new_review

# Mount static files for production UI
if os.path.exists("./static"):
    logger.info("React frontend assets detected. Mounting static file server at root '/'")
    app.mount("/", StaticFiles(directory="./static", html=True), name="static")
else:
    logger.warning("No built static frontend assets found at ./static. UI is not being served by backend.")
