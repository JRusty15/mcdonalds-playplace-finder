from sqlalchemy import Column, Integer, String, Float, Boolean, DateTime, ForeignKey
from sqlalchemy.orm import relationship
from datetime import datetime
from database import Base

class Location(Base):
    __tablename__ = "locations"
    
    id = Column(String, primary_key=True, index=True)
    name = Column(String, nullable=False)
    address = Column(String, nullable=False)
    phone = Column(String, nullable=True)
    latitude = Column(Float, nullable=False)
    longitude = Column(Float, nullable=False)
    mcd_has_playplace = Column(Boolean, default=False)
    osm_has_playplace = Column(Boolean, default=False)
    playplace_hours = Column(String, nullable=True)
    playplace_type = Column(String, nullable=True)
    last_updated = Column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    
    reviews = relationship("Review", back_populates="location", cascade="all, delete-orphan")

class Review(Base):
    __tablename__ = "reviews"
    
    id = Column(Integer, primary_key=True, index=True, autoincrement=True)
    location_id = Column(String, ForeignKey("locations.id"), nullable=False)
    author = Column(String, default="Anonymous Parent")
    rating = Column(Integer, nullable=False)
    cleanliness = Column(Integer, nullable=False)
    size_rating = Column(Integer, nullable=False)
    has_playplace = Column(Boolean, nullable=False)
    comment = Column(String, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow)
    
    location = relationship("Location", back_populates="reviews")
