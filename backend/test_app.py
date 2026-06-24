import unittest
import math
import os
import sys

# Add backend to path so we can import modules
sys.path.append(os.path.dirname(os.path.abspath(__file__)))

from main import calculate_confidence_score
from services import haversine_distance
import models
import database

class TestPlayplaceFinder(unittest.TestCase):
    def test_haversine_distance(self):
        # Test distance between Seattle (47.6062, -122.3321) and Spokane (47.6588, -117.4260)
        # It is approximately 228 miles.
        dist = haversine_distance(47.6062, -122.3321, 47.6588, -117.4260)
        self.assertTrue(220 < dist < 240, f"Distance should be around 228 miles, got {dist}")
        
    def test_calculate_confidence_score(self):
        # Mock a location
        loc = models.Location(
            id="123",
            name="Test McD",
            address="123 Main St",
            latitude=0.0,
            longitude=0.0,
            mcd_has_playplace=True,
            osm_has_playplace=False
        )
        
        # 1. Base score with only McD API listing (should be 80)
        score = calculate_confidence_score(loc, [])
        self.assertEqual(score, 80)
        
        # 2. Add OSM playplace (should be 80 + 20 = 100)
        loc.osm_has_playplace = True
        score = calculate_confidence_score(loc, [])
        self.assertEqual(score, 100)
        
        # 3. Add positive community reviews (locks to 100)
        reviews = [
            models.Review(has_playplace=True),
            models.Review(has_playplace=True)
        ]
        score = calculate_confidence_score(loc, reviews)
        self.assertEqual(score, 100)
        
        # 4. Add mixed reviews (yes_votes=1, no_votes=1 -> tie, falls back to base score of 100)
        reviews = [
            models.Review(has_playplace=True),
            models.Review(has_playplace=False)
        ]
        score = calculate_confidence_score(loc, reviews)
        self.assertEqual(score, 100)
        
        # 5. Mostly negative reviews (locks to 0)
        reviews = [
            models.Review(has_playplace=False),
            models.Review(has_playplace=False)
        ]
        score = calculate_confidence_score(loc, reviews)
        self.assertEqual(score, 0)

    def test_database_creation(self):
        # Ensure tables can be written to and read from in our SQLite database
        db = next(database.get_db())
        try:
            # Add a test location
            test_loc = models.Location(
                id="test_db_id",
                name="DB Test McD",
                address="456 Test Way",
                latitude=10.0,
                longitude=10.0,
                mcd_has_playplace=True,
                osm_has_playplace=True
            )
            db.merge(test_loc)
            db.commit()
            
            # Retrieve
            fetched = db.query(models.Location).filter(models.Location.id == "test_db_id").first()
            self.assertIsNotNone(fetched)
            self.assertEqual(fetched.name, "DB Test McD")
            
            # Cleanup
            db.delete(fetched)
            db.commit()
        finally:
            db.close()

if __name__ == "__main__":
    unittest.main()
