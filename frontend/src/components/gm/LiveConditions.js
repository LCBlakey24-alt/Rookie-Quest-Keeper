import React from 'react';
import { ChevronRight, CloudFog, CloudLightning, CloudRain, CloudSun, Snowflake, Sun, Wind } from 'lucide-react';

const weatherIcons = { clear: Sun, rain: CloudRain, storm: CloudLightning, fog: CloudFog, snow: Snowflake, ash: Wind };

export default function LiveConditions({ conditions, onOpen }) {
  const { calendar, forecast, weather } = conditions;
  const month = calendar?.custom_months?.[calendar.current_month - 1];
  const day = forecast?.day ?? calendar?.current_day;
  const year = forecast?.year ?? calendar?.current_year;
  const monthName = forecast?.month || month?.name;
  const pattern = typeof forecast?.pattern === 'string' ? forecast.pattern : '';
  const season = forecast?.season || month?.season || pattern.charAt(0).toUpperCase() + pattern.slice(1);
  const date = day && typeof monthName === 'string' ? [day, monthName].join(' ') : '';
  const hasWeather = typeof weather === 'string' && weather.trim();
  const Icon = hasWeather && Object.hasOwn(weatherIcons, weather) ? weatherIcons[weather] : CloudSun;

  if (!onOpen) {
    return date ? <small>{date}{year != null && ', ' + year}</small> : null;
  }

  return (
    <button type="button" className="rqk-live-conditions" onClick={onOpen}>
      <Icon size={20} aria-hidden="true" />
      <span className="rqk-live-conditions__details">
        {date && <strong>{date}{year != null && ', ' + year}</strong>}
        {typeof season === 'string' && season && <span>{season}</span>}
        <strong>{hasWeather ? weather.charAt(0).toUpperCase() + weather.slice(1) : 'Set weather'}</strong>
        {forecast?.overridden && <span className="rqk-live-conditions__override">GM override</span>}
      </span>
      <span className="sr-only">Open environment</span>
      <ChevronRight size={17} aria-hidden="true" />
    </button>
  );
}
