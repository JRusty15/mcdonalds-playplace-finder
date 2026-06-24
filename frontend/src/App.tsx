import React, { useState, useEffect, useRef } from 'react';
import L from 'leaflet';
import { 
  MapPin, 
  Search, 
  Navigation, 
  Sparkles, 
  ThumbsUp, 
  ThumbsDown, 
  Star, 
  Route, 
  X, 
  Calendar, 
  Phone, 
  ShieldAlert, 
  ShieldCheck, 
  Info,
  ChevronLeft,
  ChevronRight,
  Menu
} from 'lucide-react';
import './App.css';

interface Review {
  id: number;
  location_id: string;
  author: string;
  rating: number;
  cleanliness: number;
  size_rating: number;
  has_playplace: boolean;
  comment: string;
  created_at: string;
}

interface Location {
  id: string;
  name: string;
  address: string;
  phone: string | null;
  latitude: number;
  longitude: number;
  mcd_has_playplace: boolean;
  osm_has_playplace: boolean;
  playplace_hours: string | null;
  playplace_type: string | null;
  confidence_score: number;
  distance?: number;
  distance_to_route?: number;
  reviews: Review[];
}

export default function App() {
  const [sidebarOpen, setSidebarOpen] = useState(window.innerWidth > 768);
  const [searchTab, setSearchTab] = useState<'near' | 'route'>('near');
  const [nearQuery, setNearQuery] = useState(localStorage.getItem('mcd_playplace_last_query') || '');
  const [routeStart, setRouteStart] = useState(localStorage.getItem('mcd_playplace_route_start') || '');
  const [routeEnd, setRouteEnd] = useState(localStorage.getItem('mcd_playplace_route_end') || '');
  const [routeRadius, setRouteRadius] = useState('5');
  
  const [locations, setLocations] = useState<Location[]>([]);
  const [selectedLocation, setSelectedLocation] = useState<Location | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  
  // Review form states
  const [showReviewForm, setShowReviewForm] = useState(false);
  const [authorName, setAuthorName] = useState('');
  const [rating, setRating] = useState(5);
  const [cleanliness, setCleanliness] = useState(5);
  const [sizeRating, setSizeRating] = useState(5);
  const [hasPlayplaceVerify, setHasPlayplaceVerify] = useState<boolean | null>(true);
  const [reviewComment, setReviewComment] = useState('');
  
  // Leaflet references
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markersGroupRef = useRef<L.FeatureGroup | null>(null);
  const routeLineRef = useRef<L.Polyline | null>(null);

  // Auto-fetch locations for last known location on mount
  useEffect(() => {
    const lastLat = localStorage.getItem('mcd_playplace_last_lat');
    const lastLng = localStorage.getItem('mcd_playplace_last_lng');
    if (lastLat && lastLng) {
      const lat = parseFloat(lastLat);
      const lng = parseFloat(lastLng);
      setLoading(true);
      fetch(`/api/locations?lat=${lat}&lng=${lng}&radius=25`)
        .then(response => {
          if (response.ok) return response.json();
          throw new Error("Local cache load failed");
        })
        .then(data => {
          setLocations(data);
        })
        .catch(err => {
          console.error("Initial search load failed:", err);
        })
        .finally(() => {
          setLoading(false);
        });
    }
  }, []);

  // Initialize Leaflet Map
  useEffect(() => {
    if (mapContainerRef.current && !mapRef.current) {
      // Default center is Seattle, WA or reads last panned center/search
      const lastLat = localStorage.getItem('mcd_playplace_last_lat');
      const lastLng = localStorage.getItem('mcd_playplace_last_lng');
      const lastZoom = localStorage.getItem('mcd_playplace_last_zoom');
      
      const defaultCenter: L.LatLngTuple = lastLat && lastLng 
        ? [parseFloat(lastLat), parseFloat(lastLng)] 
        : [47.6062, -122.3321];
        
      const defaultZoom = lastZoom ? parseInt(lastZoom) : 11;

      // Disable default zoom controls
      const map = L.map(mapContainerRef.current, { zoomControl: false }).setView(defaultCenter, defaultZoom);
      
      L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
      }).addTo(map);
      
      // Move zoom controls to top-right
      L.control.zoom({ position: 'topright' }).addTo(map);
      
      // Collapse sidebar on mobile when clicking on the map
      map.on('click', () => {
        if (window.innerWidth <= 768) {
          setSidebarOpen(false);
        }
      });

      // Save map state in localStorage on pan or zoom movements
      map.on('moveend', () => {
        const center = map.getCenter();
        localStorage.setItem('mcd_playplace_last_lat', center.lat.toString());
        localStorage.setItem('mcd_playplace_last_lng', center.lng.toString());
        localStorage.setItem('mcd_playplace_last_zoom', map.getZoom().toString());
      });
      
      mapRef.current = map;
      markersGroupRef.current = L.featureGroup().addTo(map);
    }

    return () => {
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
      }
    };
  }, []);

  // Update map markers when locations change
  useEffect(() => {
    if (!mapRef.current || !markersGroupRef.current) return;
    
    // Clear old markers
    markersGroupRef.current.clearLayers();
    
    if (routeLineRef.current) {
      routeLineRef.current.remove();
      routeLineRef.current = null;
    }

    if (locations.length === 0) return;

    const bounds: L.LatLngTuple[] = [];

    locations.forEach((loc) => {
      const pinColor = loc.confidence_score >= 80 ? '#34a853' : loc.confidence_score >= 40 ? '#fbbc05' : '#ea4335';
      const customIcon = L.divIcon({
        html: `
          <div style="
            background-color: ${pinColor};
            width: 32px;
            height: 32px;
            border-radius: 50%;
            border: 2.5px solid white;
            box-shadow: 0 3px 8px rgba(0,0,0,0.35);
            display: flex;
            align-items: center;
            justify-content: center;
            color: white;
            font-weight: 800;
            font-family: Arial, sans-serif;
            font-size: 15px;
          ">M</div>
        `,
        className: 'custom-pin',
        iconSize: [32, 32],
        iconAnchor: [16, 16],
        popupAnchor: [0, -16]
      });

      const marker = L.marker([loc.latitude, loc.longitude], { icon: customIcon });
      
      // Bind descriptive popup
      marker.bindPopup(`
        <div style="font-family: sans-serif; width: 180px;">
          <h4 style="margin: 0 0 4px 0; font-size: 14px; font-weight: 700; color: #da291c;">${loc.name}</h4>
          <p style="margin: 0 0 6px 0; font-size: 12px; color: #5f5c56;">${loc.address}</p>
          <div style="
            background-color: ${pinColor}1A;
            color: ${pinColor};
            font-weight: 700;
            font-size: 11px;
            padding: 3px 6px;
            border-radius: 4px;
            display: inline-block;
          ">${loc.confidence_score}% Confidence</div>
        </div>
      `);

      marker.on('click', () => {
        setSelectedLocation(loc);
        if (mapRef.current) {
          const centerLat = window.innerWidth <= 768 ? loc.latitude - 0.003 : loc.latitude;
          mapRef.current.setView([centerLat, loc.longitude], 15);
        }
      });

      markersGroupRef.current?.addLayer(marker);
      bounds.push([loc.latitude, loc.longitude]);
    });

    // Auto fit map bounds
    if (bounds.length > 0) {
      mapRef.current.fitBounds(bounds, { padding: [50, 50] });
    }
  }, [locations]);

  // Geocode an address using Nominatim (free, open source OSM)
  const geocodeAddress = async (query: string): Promise<{lat: number, lng: number, countryCode: string} | null> => {
    try {
      const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=1`;
      const response = await fetch(url, {
        headers: {
          'User-Agent': 'McDonaldsPlayplaceFinder/1.0'
        }
      });
      if (response.ok) {
        const data = await response.json();
        if (data && data.length > 0) {
          const addressDetails = data[0];
          // Determine country code if available
          let countryCode = 'us';
          return {
            lat: parseFloat(addressDetails.lat),
            lng: parseFloat(addressDetails.lon),
            countryCode
          };
        }
      }
    } catch (e) {
      console.error("Geocoding failed:", e);
    }
    return null;
  };

  // Perform "Find Near Me" Search
  const handleNearSearch = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!nearQuery.trim()) return;

    setLoading(true);
    setError(null);
    setSelectedLocation(null);

    try {
      const geoResult = await geocodeAddress(nearQuery);
      if (!geoResult) {
        setError("Could not find the coordinates for that location. Please try another address or city name.");
        setLoading(false);
        return;
      }

      // Fly to the geocoded location immediately to give visual feedback
      if (mapRef.current) {
        mapRef.current.setView([geoResult.lat, geoResult.lng], 12);
      }

      const response = await fetch(`/api/locations?lat=${geoResult.lat}&lng=${geoResult.lng}&radius=25`);
      if (response.ok) {
        const data = await response.json();
        setLocations(data);
        if (data.length === 0) {
          setError("No McDonald's found in this radius. Try increasing the search radius or searching another city.");
        }
      } else {
        setError("Failed to fetch Playplaces from server backend.");
      }
    } catch {
      setError("An unexpected error occurred during search.");
    } finally {
      setLoading(false);
    }
  };

  // Perform Geolocation-based Near Me Search
  const handleCurrentLocationSearch = () => {
    if (!navigator.geolocation) {
      setError("Geolocation is not supported by your browser.");
      return;
    }

    setLoading(true);
    setError(null);
    setSelectedLocation(null);

    navigator.geolocation.getCurrentPosition(async (position) => {
      const { latitude, longitude } = position.coords;

      // Center the map on user's current location immediately
      if (mapRef.current) {
        mapRef.current.setView([latitude, longitude], 12);
      }

      try {
        const response = await fetch(`/api/locations?lat=${latitude}&lng=${longitude}&radius=25`);
        if (response.ok) {
          const data = await response.json();
          setLocations(data);
          setNearQuery("Your Current Location");
          if (data.length === 0) {
            setError("No McDonald's found within 25 miles of your position.");
          }
        } else {
          setError("Failed to fetch Playplaces near your location.");
        }
      } catch {
        setError("Error connecting to server backend API.");
      } finally {
        setLoading(false);
      }
    }, () => {
      setError("Unable to retrieve your location. Check your site permissions.");
      setLoading(false);
    });
  };

  // Perform Route-based Playplaces Search
  const handleRouteSearch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!routeStart.trim() || !routeEnd.trim()) return;

    setLoading(true);
    setError(null);
    setSelectedLocation(null);

    try {
      const startGeo = await geocodeAddress(routeStart);
      const endGeo = await geocodeAddress(routeEnd);

      if (!startGeo || !endGeo) {
        setError("Could not geocode either the start or destination address. Please check spelling.");
        setLoading(false);
        return;
      }

      const response = await fetch(`/api/locations/route`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          start_lat: startGeo.lat,
          start_lng: startGeo.lng,
          end_lat: endGeo.lat,
          end_lng: endGeo.lng,
          radius_miles: parseFloat(routeRadius)
        })
      });

      if (response.ok) {
        const data = await response.json();
        setLocations(data.locations);
        
        // Render OSRM route on the map
        if (data.route_geometry && mapRef.current) {
          // Geometry coordinates are in [lng, lat] format
          const latLngs = data.route_geometry.map((c: [number, number]) => [c[1], c[0]] as L.LatLngTuple);
          
          if (routeLineRef.current) {
            routeLineRef.current.remove();
          }

          routeLineRef.current = L.polyline(latLngs, {
            color: '#1a73e8',
            weight: 6,
            opacity: 0.85
          }).addTo(mapRef.current);

          // Fit map bounds to show full route + stores
          mapRef.current.fitBounds(routeLineRef.current.getBounds(), { padding: [40, 40] });
        }

        if (data.locations.length === 0) {
          setError("No McDonald's with Playplaces found along this route within your radius.");
        }
      } else {
        setError("Failed to calculate routing playplace matches.");
      }
    } catch {
      setError("An unexpected error occurred during route search.");
    } finally {
      setLoading(false);
    }
  };

  // Submit Review Form
  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedLocation || hasPlayplaceVerify === null) return;

    const payload = {
      author: authorName.trim() || "Anonymous Parent",
      rating: rating,
      cleanliness: cleanliness,
      size_rating: sizeRating,
      has_playplace: hasPlayplaceVerify,
      comment: reviewComment.trim() || "Verified location attributes."
    };

    try {
      const response = await fetch(`/api/locations/${selectedLocation.id}/reviews`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });

      if (response.ok) {
        const newReview = await response.json();
        
        // Refresh local details view
        const updatedLocation = {
          ...selectedLocation,
          reviews: [newReview, ...selectedLocation.reviews]
        };
        
        // Recalculate local mock confidence score to update state immediately
        const yesVotes = updatedLocation.reviews.filter(r => r.has_playplace).length;
        const noVotes = updatedLocation.reviews.filter(r => !r.has_playplace).length;
        let score = 0;
        if (updatedLocation.reviews.length > 0) {
          if (yesVotes > noVotes) {
            score = 100; // 100% User Verified!
          } else if (noVotes > yesVotes) {
            score = 0; // Reported Closed / Absent
          } else {
            // Tie break, use base score
            if (updatedLocation.mcd_has_playplace) score += 80;
            if (updatedLocation.osm_has_playplace) score += 20;
          }
        } else {
          if (updatedLocation.mcd_has_playplace) score += 80;
          if (updatedLocation.osm_has_playplace) score += 20;
        }
        updatedLocation.confidence_score = Math.max(0, Math.min(100, score));

        setSelectedLocation(updatedLocation);
        
        // Update locations list
        setLocations(locations.map(loc => loc.id === selectedLocation.id ? updatedLocation : loc));
        
        // Reset form
        setShowReviewForm(false);
        setAuthorName('');
        setRating(5);
        setCleanliness(5);
        setSizeRating(5);
        setReviewComment('');
      } else {
        alert("Failed to submit review. Server returned error.");
      }
    } catch (err) {
      console.error(err);
      alert("Error submitting review.");
    }
  };

  const getConfidenceLevel = (score: number) => {
    if (score === 100) return { label: 'User Verified', class: 'badge-high', icon: ShieldCheck };
    if (score >= 80) return { label: 'High Confidence', class: 'badge-high', icon: ShieldCheck };
    if (score >= 40) return { label: 'Medium Confidence', class: 'badge-medium', icon: Info };
    return { label: 'Needs Verification', class: 'badge-low', icon: ShieldAlert };
  };

  const handleCardClick = (loc: Location) => {
    setSelectedLocation(loc);
    if (window.innerWidth <= 768) {
      setSidebarOpen(false);
    }
    if (mapRef.current) {
      const centerLat = window.innerWidth <= 768 ? loc.latitude - 0.003 : loc.latitude;
      mapRef.current.setView([centerLat, loc.longitude], 15);
    }
  };

  return (
    <div className="app-container">
      {/* Sidebar (left) */}
      <div className={`sidebar ${sidebarOpen ? 'open' : 'collapsed'}`}>
        <div className="header">
          <h1>🍟 Playplace Finder 🍔</h1>
          <p>Find McDonald's with active kid playgrounds</p>
          <button 
            className="mobile-sidebar-close-btn"
            onClick={() => setSidebarOpen(false)}
            title="Close List"
          >
            <X size={20} />
          </button>
        </div>

        {/* Tab Selection */}
        <div className="tabs">
          <button 
            className={`tab-btn ${searchTab === 'near' ? 'active' : ''}`}
            onClick={() => setSearchTab('near')}
          >
            <MapPin size={16} /> Near Me
          </button>
          <button 
            className={`tab-btn ${searchTab === 'route' ? 'active' : ''}`}
            onClick={() => setSearchTab('route')}
          >
            <Route size={16} /> Road Trip Route
          </button>
        </div>

        {/* Search Forms */}
        <div className="search-form">
          {searchTab === 'near' ? (
            <form onSubmit={handleNearSearch}>
              <div className="input-group">
                <label>Find near city or address</label>
                <div className="input-container">
                  <Search size={16} className="input-icon" />
                  <input 
                    type="text" 
                    placeholder="E.g., Spokane, WA or 99201"
                    className="search-input"
                    value={nearQuery}
                    onChange={(e) => setNearQuery(e.target.value)}
                  />
                </div>
              </div>
              <button type="submit" className="btn-primary">
                <Search size={16} /> Search Area
              </button>
              <button 
                type="button" 
                className="btn-secondary"
                onClick={handleCurrentLocationSearch}
              >
                <Navigation size={16} /> Use My Current Location
              </button>
            </form>
          ) : (
            <form onSubmit={handleRouteSearch}>
              <div className="input-group">
                <label>Starting Location</label>
                <div className="input-container">
                  <MapPin size={16} className="input-icon" />
                  <input 
                    type="text" 
                    placeholder="E.g., Seattle, WA"
                    className="search-input"
                    value={routeStart}
                    onChange={(e) => setRouteStart(e.target.value)}
                  />
                </div>
              </div>
              <div className="input-group">
                <label>Destination</label>
                <div className="input-container">
                  <MapPin size={16} className="input-icon" />
                  <input 
                    type="text" 
                    placeholder="E.g., Portland, OR"
                    className="search-input"
                    value={routeEnd}
                    onChange={(e) => setRouteEnd(e.target.value)}
                  />
                </div>
              </div>
              <div className="input-group">
                <label>Max Distance off Highway (miles)</label>
                <select 
                  className="search-input" 
                  style={{ paddingLeft: '12px' }}
                  value={routeRadius}
                  onChange={(e) => setRouteRadius(e.target.value)}
                >
                  <option value="2">Within 2 miles</option>
                  <option value="5">Within 5 miles (Recommended)</option>
                  <option value="10">Within 10 miles</option>
                  <option value="20">Within 20 miles</option>
                </select>
              </div>
              <button type="submit" className="btn-primary">
                <Route size={16} /> Compute Playplaces
              </button>
            </form>
          )}
        </div>

        {/* Results List */}
        <div className="results-container">
          <div className="results-header">
            <span>Locations Found: {locations.length}</span>
          </div>

          {loading && (
            <div className="loader">
              <div className="loader-spinner"></div>
              <span>Searching databases & live maps...</span>
            </div>
          )}

          {error && !loading && (
            <div className="empty-state">
              <ShieldAlert size={48} color="#da291c" />
              <h3>Search Update</h3>
              <p>{error}</p>
            </div>
          )}

          {!loading && !error && locations.length === 0 && (
            <div className="empty-state">
              <Sparkles size={48} color="#ffc72c" />
              <h3>Ready to Find Playplaces</h3>
              <p>Enter a city, click near me, or map a family road trip to discover McDonald's with active play areas.</p>
            </div>
          )}

          {!loading && locations.map((loc) => {
            const level = getConfidenceLevel(loc.confidence_score);
            const ConfIcon = level.icon;
            const isSelected = selectedLocation?.id === loc.id;
            
            return (
              <div 
                key={loc.id} 
                className={`location-card ${isSelected ? 'selected' : ''}`}
                onClick={() => handleCardClick(loc)}
              >
                <div className="card-header">
                  <h3 className="card-title">{loc.name}</h3>
                  {loc.distance !== undefined && (
                    <span className="card-distance">{loc.distance} mi</span>
                  )}
                  {loc.distance_to_route !== undefined && (
                    <span className="card-distance">+{loc.distance_to_route} mi off route</span>
                  )}
                </div>
                <p className="card-address">{loc.address}</p>
                <div className="badges-row">
                  <span className={`badge ${level.class}`}>
                    <ConfIcon size={12} /> {level.label} ({loc.confidence_score}%)
                  </span>
                  {loc.reviews.length > 0 && (
                    <span className="badge badge-source" style={{ gap: '2px' }}>
                      <Star size={11} fill="#fbbc05" color="#fbbc05" />
                      {loc.reviews.length} feedback
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Desktop Sidebar Toggle Tab splitter */}
      <button 
        className="sidebar-toggle-tab"
        style={{ left: sidebarOpen ? '420px' : '0' }}
        onClick={() => setSidebarOpen(!sidebarOpen)}
        title={sidebarOpen ? "Collapse Panel" : "Expand Panel"}
      >
        {sidebarOpen ? <ChevronLeft size={16} /> : <ChevronRight size={16} />}
      </button>

      {/* Mobile Menu Floating Pill Button */}
      {!sidebarOpen && (
        <button 
          className="mobile-menu-btn"
          onClick={() => setSidebarOpen(true)}
        >
          <Menu size={18} /> Show List & Search
        </button>
      )}

      {/* Map area (right) */}
      <div className="map-container-wrapper">
        <div ref={mapContainerRef} className="map"></div>

        {/* Selected Location Details Panel overlay */}
        {selectedLocation && (
          <div className="detail-panel">
            <div className="detail-header">
              <button className="close-btn" onClick={() => setSelectedLocation(null)}>
                <X size={20} />
              </button>
              <h3 className="detail-title">{selectedLocation.name}</h3>
              <div className="badges-row">
                <span className={`badge ${getConfidenceLevel(selectedLocation.confidence_score).class}`}>
                  {selectedLocation.confidence_score}% Confidence
                </span>
              </div>
            </div>

            <div className="detail-body">
              <div className="info-section">
                <div className="info-row">
                  <MapPin size={18} />
                  <span>{selectedLocation.address}</span>
                </div>
                {selectedLocation.phone && (
                  <div className="info-row">
                    <Phone size={18} />
                    <span>{selectedLocation.phone}</span>
                  </div>
                )}
                <div className="info-row">
                  <Calendar size={18} />
                  <span>PlayPlace: {selectedLocation.playplace_type || "Standard Indoor"}</span>
                </div>
              </div>

              {/* Confidence breakdown */}
              <div className="confidence-meter">
                <div className="confidence-header">
                  <h4>Playplace Confidence Rating</h4>
                  <strong>{selectedLocation.confidence_score}/100</strong>
                </div>
                <div className="meter-bar">
                  <div 
                    className="meter-fill" 
                    style={{ 
                      width: `${selectedLocation.confidence_score}%`,
                      backgroundColor: selectedLocation.confidence_score >= 80 ? '#34a853' : selectedLocation.confidence_score >= 40 ? '#fbbc05' : '#ea4335'
                    }}
                  ></div>
                </div>
                <div className="sources-list">
                  {selectedLocation.reviews.length > 0 ? (
                    <div className="source-item" style={{ width: '100%', borderBottom: '1px dashed var(--border-color)', paddingBottom: '8px', marginBottom: '8px' }}>
                      <span style={{ fontWeight: '700', color: selectedLocation.confidence_score === 100 ? '#137333' : '#c5221f' }}>
                        {selectedLocation.confidence_score === 100 ? "⭐ User Verified Lock: 100% Active Playplace!" : "🚫 Community Report: 0% Confidence (No active Playplace)"}
                      </span>
                    </div>
                  ) : null}
                  <div className="source-item">
                    <span>Official Restaurant Amenities List</span>
                    <span className="source-item-status">
                      {selectedLocation.mcd_has_playplace ? (
                        <><ThumbsUp size={12} color="#34a853" /> Has Playplace (+80%)</>
                      ) : (
                        <><ThumbsDown size={12} color="#ea4335" /> No play amenity listed</>
                      )}
                    </span>
                  </div>
                  <div className="source-item">
                    <span>OpenStreetMap Community Database</span>
                    <span className="source-item-status">
                      {selectedLocation.osm_has_playplace ? (
                        <><ThumbsUp size={12} color="#34a853" /> Playground tagged (+20%)</>
                      ) : (
                        <><ThumbsDown size={12} color="#ea4335" /> No playground tag</>
                      )}
                    </span>
                  </div>
                  <div className="source-item">
                    <span>Crowdsourced Parental Verifications</span>
                    <span className="source-item-status">
                      {selectedLocation.reviews.length > 0 ? (
                        (() => {
                          const yes = selectedLocation.reviews.filter(r => r.has_playplace).length;
                          const ratio = yes / selectedLocation.reviews.length;
                          return (
                            <><ThumbsUp size={12} color={ratio >= 0.5 ? '#34a853' : '#ea4335'} /> {yes}/{selectedLocation.reviews.length} confirm</>
                          );
                        })()
                      ) : (
                        <><Info size={12} color="#5f5c56" /> No community feedback yet</>
                      )}
                    </span>
                  </div>
                </div>
              </div>

              {/* User reviews list */}
              <div className="reviews-section-title">
                <span>Community Feedback</span>
                <button 
                  className="add-review-btn"
                  onClick={() => setShowReviewForm(!showReviewForm)}
                >
                  {showReviewForm ? "Cancel Feedback" : "+ Add Feedback"}
                </button>
              </div>

              {/* Add Feedback Form */}
              {showReviewForm && (
                <form onSubmit={handleReviewSubmit} className="review-form">
                  <h4>Verify this McDonald's</h4>
                  <div className="verification-row">
                    <button 
                      type="button" 
                      className={`verification-btn yes ${hasPlayplaceVerify === true ? 'active' : ''}`}
                      onClick={() => setHasPlayplaceVerify(true)}
                    >
                      <ThumbsUp size={14} /> Has Active Playplace
                    </button>
                    <button 
                      type="button" 
                      className={`verification-btn no ${hasPlayplaceVerify === false ? 'active' : ''}`}
                      onClick={() => setHasPlayplaceVerify(false)}
                    >
                      <ThumbsDown size={14} /> No Playplace / Closed
                    </button>
                  </div>

                  <div className="rating-selectors">
                    <div className="rating-select-row">
                      <span>Overall Rating</span>
                      <div className="star-rating">
                        {[1,2,3,4,5].map(val => (
                          <button 
                            key={val} 
                            type="button" 
                            className={`star-btn ${rating >= val ? 'active' : ''}`}
                            onClick={() => setRating(val)}
                          >
                            <Star size={14} fill={rating >= val ? '#fbbc05' : 'none'} />
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="rating-select-row">
                      <span>Cleanliness</span>
                      <div className="star-rating">
                        {[1,2,3,4,5].map(val => (
                          <button 
                            key={val} 
                            type="button" 
                            className={`star-btn ${cleanliness >= val ? 'active' : ''}`}
                            onClick={() => setCleanliness(val)}
                          >
                            <Star size={14} fill={cleanliness >= val ? '#fbbc05' : 'none'} />
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="rating-select-row">
                      <span>Playplace Size & Toys</span>
                      <div className="star-rating">
                        {[1,2,3,4,5].map(val => (
                          <button 
                            key={val} 
                            type="button" 
                            className={`star-btn ${sizeRating >= val ? 'active' : ''}`}
                            onClick={() => setSizeRating(val)}
                          >
                            <Star size={14} fill={sizeRating >= val ? '#fbbc05' : 'none'} />
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <input 
                    type="text" 
                    placeholder="Your Name (e.g. Parent of 2)"
                    className="search-input"
                    style={{ paddingLeft: '12px', marginBottom: '12px' }}
                    value={authorName}
                    onChange={(e) => setAuthorName(e.target.value)}
                  />

                  <textarea 
                    placeholder="Write a comment about playground cleanliness, size, or active hours..."
                    className="review-textarea"
                    value={reviewComment}
                    onChange={(e) => setReviewComment(e.target.value)}
                  />

                  <div className="form-actions">
                    <button 
                      type="button" 
                      className="btn-cancel"
                      onClick={() => setShowReviewForm(false)}
                    >
                      Cancel
                    </button>
                    <button type="submit" className="btn-submit">
                      Submit Feedback
                    </button>
                  </div>
                </form>
              )}

              {/* Reviews Feed */}
              {selectedLocation.reviews.length === 0 ? (
                <p style={{ fontSize: '13px', color: 'var(--text-muted)', textAlign: 'center', padding: '16px 0' }}>
                  No feedback for this store yet. Be the first parent to verify this playground!
                </p>
              ) : (
                selectedLocation.reviews.map((rev) => (
                  <div key={rev.id} className="review-card">
                    <div className="review-meta">
                      <strong>{rev.author}</strong>
                      <span>{new Date(rev.created_at).toLocaleDateString()}</span>
                    </div>
                    <div style={{ display: 'flex', gap: '8px', alignItems: 'center', marginBottom: '4px' }}>
                      <div className="review-stars">
                        {[1,2,3,4,5].map(v => (
                          <Star 
                            key={v} 
                            size={11} 
                            fill={rev.rating >= v ? '#fbbc05' : 'none'} 
                            color={rev.rating >= v ? '#fbbc05' : '#e9e7e0'} 
                          />
                        ))}
                      </div>
                      <span className={`badge ${rev.has_playplace ? 'badge-high' : 'badge-low'}`} style={{ fontSize: '10px', padding: '1px 4px' }}>
                        {rev.has_playplace ? "Playplace Verified" : "Unverified / No Playplace"}
                      </span>
                    </div>
                    <p className="review-comment">{rev.comment}</p>
                    <div className="review-ratings">
                      <span>Cleanliness: {rev.cleanliness}/5</span>
                      <span>Playplace size: {rev.size_rating}/5</span>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
