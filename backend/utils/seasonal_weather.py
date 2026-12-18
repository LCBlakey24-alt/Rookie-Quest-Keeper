"""Resolve the campaign's weather without changing its calendar or saved scene."""

# Each slot is equally likely. Climate choices are independent of local season names.
WEATHER_PATTERNS = {
    "spring": ("rain", "rain", "clear", "clear", "fog", "storm"),
    "summer": ("clear", "clear", "clear", "clear", "rain", "storm"),
    "autumn": ("fog", "fog", "rain", "rain", "clear", "storm"),
    "winter": ("snow", "snow", "snow", "clear", "fog", "storm"),
    "rainy": ("rain", "rain", "rain", "rain", "storm", "fog"),
    "dry": ("clear", "clear", "clear", "clear", "clear", "fog"),
}


def calendar_forecast(campaign_id, calendar):
    if not isinstance(calendar, dict):
        return None
    year, month, day = (calendar.get(key) for key in ("current_year", "current_month", "current_day"))
    months = calendar.get("custom_months") or []
    if (not isinstance(months, list) or not all(type(v) is int for v in (year, month, day))
            or not 1 <= month <= len(months)):
        return None
    current = months[month - 1]
    if not isinstance(current, dict) or not isinstance(current.get("name"), str):
        return None
    pattern = current.get("weather_pattern")
    if (not isinstance(pattern, str) or pattern not in WEATHER_PATTERNS
            or type(current.get("days")) is not int or not 1 <= day <= current["days"]):
        return None
    date = f"{year}/{month}/{day}"
    # Same 32-bit FNV-1a seed as the standalone local workspace.
    seed = 2166136261
    for char in f"{campaign_id}|{date}":
        seed = ((seed ^ ord(char)) * 16777619) & 0xffffffff
    choices = WEATHER_PATTERNS[pattern]
    weather = choices[seed % len(choices)]
    return {"date": date, "month": current["name"], "day": day, "year": year,
            "season": current.get("season") or "", "pattern": pattern, "weather": weather}


def resolve_weather(environment, forecast):
    shared_fields = ("weather", "lighting", "mood", "location", "notes", "background_image",
                     "background_prompt", "updated_at", "updated_by")
    scene = {key: environment[key] for key in shared_fields if key in environment}
    override_date = environment.get("weather_override_date")
    override = environment.get("weather_override_value")
    if forecast:
        overridden = forecast["date"] == override_date and bool(override)
        scene["forecast"] = {**forecast, "overridden": overridden}
        scene["weather"] = override if overridden else forecast["weather"]
    return scene


def current_forecast(environment, forecast):
    """Weather shown on the GM calendar and Live Play overview, including overrides."""
    if not forecast:
        return None
    scene = resolve_weather(environment or {}, forecast)
    return {**scene["forecast"], "current_weather": scene["weather"]}


async def read_forecast(db, campaign_id):
    calendar = await db.calendars.find_one(
        {"campaign_id": campaign_id}, {"current_day": 1, "current_month": 1, "current_year": 1, "custom_months": 1}
    )
    return calendar_forecast(campaign_id, calendar)
