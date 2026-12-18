import patterns from './weatherPatterns.json';

export function defaultPreviewCalendar(campaignId) {
  const monthLengths = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const names = 'January February March April May June July August September October November December'.split(' ');
  return {
    campaign_id: campaignId, calendar_type: 'gregorian', current_year: 1, current_month: 1, current_day: 1,
    days_per_week: 7, custom_months: names.map((name, index) => ({ name, days: monthLengths[index] })),
  };
}

export function previewCalendarView(calendar) {
  const { campaign_id, current_year: year, current_month, current_day: day } = calendar;
  const month = calendar.custom_months?.[current_month - 1];
  const pattern = month?.weather_pattern;
  let forecast = null;
  if (month && Object.hasOwn(patterns, pattern) && day >= 1 && day <= month.days) {
    const date = [year, current_month, day].join('/');
    let seed = 2166136261;
    for (const char of campaign_id + '|' + date) seed = Math.imul(seed ^ char.codePointAt(0), 16777619) >>> 0;
    const choices = patterns[pattern];
    forecast = { date, year, month: month.name, day, season: month.season || '', pattern, weather: choices[seed % choices.length] };
  }
  return { ...calendar, weather_patterns: Object.keys(patterns), seasonal_forecast: forecast };
}

export function previewScene(scene, forecast) {
  const { weather_override_date, weather_override_value, ...visible } = scene;
  if (forecast) {
    const overridden = weather_override_date === forecast.date && Boolean(weather_override_value);
    visible.forecast = { ...forecast, overridden };
    visible.weather = overridden ? weather_override_value : forecast.weather;
  }
  return visible;
}
