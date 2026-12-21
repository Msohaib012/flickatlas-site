#!/usr/bin/env python3
"""Offline unit tests for the news scope gate (scripts/news_scope.py).

Doctrine: FlickAtlas news sirf film/TV/entertainment — politics kabhi
nahi, sports/shopping deals/weather/business aur ghair-entertainment
crime-accident bhi nahi. Entertainment-adjacent stories (film par
minister ka bayan, OTT deal, awards me football club, celeb ad par
council hearing) rehni chahiyein. Cases asal 2026-12-21 homepage
audit ki headlines se liye gaye hain.
"""
import importlib.util
import os
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def load_module(name, filename):
    spec = importlib.util.spec_from_file_location(
        name, os.path.join(ROOT, "scripts", filename))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


scope = load_module("news_scope", "news_scope.py")
batch = load_module("gemini_batch_scope", "gemini_batch.py")


OFF_TOPIC = [
    # politics
    "How 2026 Reshaped West Bengal: Mamata Banerjee's Ouster, BJP "
    "Ascendancy, and Major Policy Overhauls",
    "Democratic Lawmakers Back Timothée Chalamet's Call for AI Regulation",
    "How to Watch 2026 Midterm Election Results and Live Coverage",
    "Prime Minister Shehbaz Sharif attributes economic achievements to "
    "civil-military cooperation",
    # sports
    "Australian Cricketers Association CEO Backs Mitchell Marsh Over IPL Exit",
    "MS Dhoni Concludes IPL Career and Takes on CSK Mentor Role for 2027",
    "How to Stream the 2026 NBA Cup Championship Game Between Spurs and Celtics",
    # shopping / deals
    "Amazon Black Friday 2026 Video Game Deals Offer Major Discounts on Top Titles",
    "Currys Black Friday Sale Discounts Premium Gaming Headsets to Under £50",
    "Skinny Sneakers Make a Major Comeback With Retro Styles and Great Deals",
    # weather
    "Tomasz Schafernaker Delivers Final BBC Weather Forecast After 26 Years",
    "Fresh Snowfall Transforms Kashmir Higher Reaches Into Winter Wonderland",
    # business / finance
    "Rupees 2026 Journey: From Record Low To Recovery And Turnaround",
    "Understanding Investment Strategies: A Beginner's Guide to Stock Market Planning",
    "Kumar Vishwas's Eldest Daughter Agrata Sharma Highlights "
    "Entrepreneurial Journey and Teases Upcoming Venture",
    # crime / accident (entertainment se related nahi)
    "Minibus Skids Off Snowbound Road in Sonamarg, 12 Tourists Among 13 Injured",
    "Deadly Building Collapse Strikes Brooklyn Neighborhood",
]

ON_TOPIC = [
    # aam entertainment
    "HBO Unveils Highly Anticipated Live-Action Harry Potter Series",
    "Vrushakarma Box Office Collection Day 17: Naga Chaitanya Starrer "
    "Crosses Rs 52 Crore Net",
    "Artios Awards 2027 Nominations Feature The Odyssey and Michael",
    "Zehar-e-Mohabbat Episode 36 — Watch Online on HUM TV",
    # entertainment-adjacent: blocklist lafz hai, story entertainment hai
    "AICWA Appeals to Prime Minister Modi to Block Netflix Release of "
    "Pakistani Series",
    "Mahesh Babu Meets Telangana Chief Minister Revanth Reddy Ahead of "
    "Varanasi Release",
    "Tamil Nadu Minister Slams CBFC Over Muting Dr BR Ambedkar's Name "
    "in 'Makkal Kaavalan'",
    "Shah Rukh Khan's King Secures Record-Breaking OTT Deal Valued at "
    "150 Crore",
    "No Win for India at the International Emmy Awards as Real Kashmir "
    "Football Club Misses Out",
    "Netflix Unveils Trailer for Olympic Boxing Drama Fight for '84",
    "Sydney Sweeney’s Viral Nude Ad Faces Fresh Scrutiny at New York "
    "City Council Hearing",
    "The Drop: A Snowfall Saga Renewed For Season 2 At FX",
    "Honey Singh Mourns Nephew Vidit Auluck After Fatal Jalandhar Car Crash",
    "Star Trek Ascendancy Expands With The Final Frontier Tabletop Release",
]


class NewsScopeTests(unittest.TestCase):
    def test_off_topic_headlines_are_rejected(self):
        for headline in OFF_TOPIC:
            with self.subTest(headline=headline):
                self.assertIsNotNone(scope.off_topic_reason(headline))

    def test_entertainment_headlines_pass(self):
        for headline in ON_TOPIC:
            with self.subTest(headline=headline):
                self.assertIsNone(scope.off_topic_reason(headline))

    def test_reason_names_the_topic(self):
        self.assertEqual(
            scope.off_topic_reason(OFF_TOPIC[0]), "off-topic:politics")
        self.assertEqual(
            scope.off_topic_reason(
                "Amazon Black Friday 2026 Video Game Deals"),
            "off-topic:shopping")

    def test_empty_headline_is_not_off_topic(self):
        self.assertIsNone(scope.off_topic_reason(""))
        self.assertIsNone(scope.off_topic_reason(None))

    def test_quality_gate_rejects_off_topic_draft(self):
        draft = {
            "headline": "Australian Cricketers Association CEO Backs "
                        "Mitchell Marsh Over IPL Exit",
            "body": [{"h": f"Section {i}", "p": ["word " * 60]}
                     for i in range(6)],
            "facts": ["a", "b", "c"],
        }
        ok, reason = batch.quality_check(draft)
        self.assertFalse(ok)
        self.assertEqual(reason, "off-topic:sports")


if __name__ == "__main__":
    unittest.main()
