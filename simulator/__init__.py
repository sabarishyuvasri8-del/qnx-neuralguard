"""Deterministic synthetic workload simulator (explicitly labeled synthetic)."""

from .scenarios import SCENARIO_CATALOG, generate_scenario_events

__all__ = ["SCENARIO_CATALOG", "generate_scenario_events"]
