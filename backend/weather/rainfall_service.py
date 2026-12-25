"""Simulated regional & seasonal rainfall service for AgriTrust."""

from __future__ import annotations

import hashlib
from dataclasses import dataclass
from typing import Dict, List


@dataclass(frozen=True)
class RegionBaseline:
    region: str
    season: str
    historical_avg_mm: float
    default_threshold_mm: float
    drought_warning_mm: float
    station_id: str


REGION_BASELINES: Dict[tuple[str, str], RegionBaseline] = {
    ("Maharashtra", "Kharif 2026"): RegionBaseline("Maharashtra", "Kharif 2026", 780.0, 520.0, 620.0, "IMD-MH-43063"),
    ("Punjab", "Kharif 2026"): RegionBaseline("Punjab", "Kharif 2026", 540.0, 380.0, 440.0, "IMD-PB-42097"),
    ("Karnataka", "Kharif 2026"): RegionBaseline("Karnataka", "Kharif 2026", 720.0, 480.0, 570.0, "IMD-KA-43295"),
    ("Tamil Nadu", "Rabi 2026"): RegionBaseline("Tamil Nadu", "Rabi 2026", 460.0, 310.0, 370.0, "IMD-TN-43279"),
    ("Madhya Pradesh", "Kharif 2026"): RegionBaseline("Madhya Pradesh", "Kharif 2026", 810.0, 540.0, 640.0, "IMD-MP-42667"),
    ("Andhra Pradesh", "Kharif 2026"): RegionBaseline("Andhra Pradesh", "Kharif 2026", 690.0, 460.0, 540.0, "IMD-AP-43181"),
    ("Gujarat", "Kharif 2026"): RegionBaseline("Gujarat", "Kharif 2026", 650.0, 430.0, 510.0, "IMD-GJ-42647"),
    ("Uttar Pradesh", "Rabi 2026"): RegionBaseline("Uttar Pradesh", "Rabi 2026", 390.0, 260.0, 315.0, "IMD-UP-42369"),
}

ALL_REGIONS = sorted({r for r, _ in REGION_BASELINES.keys()})
ALL_SEASONS = ["Kharif 2026", "Rabi 2026"]

# Fallback baseline for any (region, season) combo
def get_baseline(region: str, season: str) -> RegionBaseline:
    key = (region, season)
    if key in REGION_BASELINES:
        return REGION_BASELINES[key]
    for (r, _), val in REGION_BASELINES.items():
        if r == region:
            factor = 0.62 if "Rabi" in season else 1.0
            return RegionBaseline(
                region=region,
                season=season,
                historical_avg_mm=round(val.historical_avg_mm * factor, 1),
                default_threshold_mm=round(val.default_threshold_mm * factor, 1),
                drought_warning_mm=round(val.drought_warning_mm * factor, 1),
                station_id=val.station_id,
            )
    return RegionBaseline(
        region=region,
        season=season,
        historical_avg_mm=650.0 if "Kharif" in season else 410.0,
        default_threshold_mm=440.0 if "Kharif" in season else 280.0,
        drought_warning_mm=520.0 if "Kharif" in season else 335.0,
        station_id="IMD-SIM-0001",
    )


def list_region_baselines() -> List[Dict]:
    return [
        {
            "region": b.region,
            "season": b.season,
            "historical_avg_mm": b.historical_avg_mm,
            "default_threshold_mm": b.default_threshold_mm,
            "drought_warning_mm": b.drought_warning_mm,
            "station_id": b.station_id,
        }
        for b in REGION_BASELINES.values()
    ]


def simulate_rainfall(region: str, season: str, scenario: str = "normal") -> Dict:
    """
    Generate a deterministic-yet-realistic simulated rainfall reading for a region & season.
    scenario: 'normal' | 'moderate_drought' | 'severe_drought' | 'excess'
    """
    base = get_baseline(region, season)
    digest = int(hashlib.sha256(f"{region}|{season}|{scenario}".encode()).hexdigest()[:8], 16)
    jitter = ((digest % 100) / 100.0 - 0.5) * 0.08  # +/-4%

    if scenario == "severe_drought":
        ratio = 0.44 + jitter
        severity = "Severe Deficit"
    elif scenario == "moderate_drought":
        ratio = 0.61 + jitter
        severity = "Moderate Deficit"
    elif scenario == "excess":
        ratio = 1.24 + jitter
        severity = "Above Normal"
    else:
        ratio = 0.96 + jitter
        severity = "Normal"

    actual_mm = round(max(60.0, base.historical_avg_mm * ratio), 1)
    deficit_pct = round(max(0.0, (base.historical_avg_mm - actual_mm) / base.historical_avg_mm * 100.0), 1)

    return {
        "region": region,
        "season": season,
        "station_id": base.station_id,
        "historical_avg_mm": base.historical_avg_mm,
        "default_threshold_mm": base.default_threshold_mm,
        "actual_mm": actual_mm,
        "deficit_pct": deficit_pct,
        "severity": severity,
        "scenario": scenario,
        "source": "Simulated IMD-Style Weather Oracle",
    }


def classify_severity(actual_mm: float, historical_avg_mm: float, threshold_mm: float) -> str:
    if actual_mm < threshold_mm * 0.72:
        return "Severe Deficit"
    if actual_mm < threshold_mm:
        return "Moderate Deficit"
    if actual_mm < historical_avg_mm * 0.85:
        return "Below Average"
    if actual_mm > historical_avg_mm * 1.18:
        return "Above Normal"
    return "Normal"


def calculate_payout(
    observed_mm: float,
    threshold_mm: float,
    coverage_amount: float,
    outstanding_balance: float,
) -> Dict:
    """
    Transparent parametric payout formula:
    - If observed_mm >= threshold_mm: NOT eligible (payout = 0)
    - Deficit ratio below threshold = (threshold_mm - observed_mm) / threshold_mm
    - Tiered severity factor:
        * < 20% below threshold -> 40% of coverage
        * 20% - 35% below threshold -> 70% of coverage
        * > 35% below threshold -> 100% of coverage
    - Final payout is capped at min(coverage_amount, outstanding_balance)
    """
    if outstanding_balance <= 0:
        return {
            "eligible": False,
            "reason": "Loan balance is already zero (closed).",
            "shortfall_mm": 0.0,
            "shortfall_pct": 0.0,
            "tier_rate": 0.0,
            "calculated_amount": 0.0,
        }

    if observed_mm >= threshold_mm:
        return {
            "eligible": False,
            "reason": (
                f"Observed rainfall ({observed_mm:.1f} mm) met or exceeded the "
                f"policy threshold ({threshold_mm:.1f} mm). No payout triggered."
            ),
            "shortfall_mm": 0.0,
            "shortfall_pct": 0.0,
            "tier_rate": 0.0,
            "calculated_amount": 0.0,
        }

    shortfall_mm = round(threshold_mm - observed_mm, 1)
    shortfall_pct = round(shortfall_mm / threshold_mm * 100.0, 1)

    if shortfall_pct >= 35.0:
        tier_rate = 1.0
        tier_label = "Severe Trigger (100% of insured cover)"
    elif shortfall_pct >= 20.0:
        tier_rate = 0.70
        tier_label = "Moderate Trigger (70% of insured cover)"
    else:
        tier_rate = 0.40
        tier_label = "Early Deficit Trigger (40% of insured cover)"

    raw_payout = round(coverage_amount * tier_rate, 0)
    capped = round(min(raw_payout, coverage_amount, outstanding_balance), 0)

    return {
        "eligible": True,
        "reason": (
            f"Observed rainfall ({observed_mm:.1f} mm) is {shortfall_mm:.1f} mm "
            f"({shortfall_pct:.1f}%) below policy threshold ({threshold_mm:.1f} mm). "
            f"{tier_label}."
        ),
        "shortfall_mm": shortfall_mm,
        "shortfall_pct": shortfall_pct,
        "tier_rate": tier_rate,
        "calculated_amount": capped,
    }
