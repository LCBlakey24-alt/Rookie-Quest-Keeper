import React from 'react';
import { OUTER_WHEEL_RADIUS, notchPaths } from './hexGeometry';
import './WheelNotches.css';

const PATHS = notchPaths();

/**
 * The outer wheel: a wider circle round a wheel's case, with ruler notches
 * between the two. Decoration only: the notches turn slowly by themselves
 * (still for people who ask for reduced motion), and take no taps.
 */
export default function WheelNotches() {
  return (
    <g className="wheel-notches" aria-hidden="true" data-testid="wheel-notches">
      <circle className="wheel-notches__rim" r={OUTER_WHEEL_RADIUS} />
      <g className="wheel-notches__turn" data-testid="wheel-notches-turn">
        <path className="wheel-notches__minor" d={PATHS.minor} />
        <path className="wheel-notches__medium" d={PATHS.medium} />
        <path className="wheel-notches__major" d={PATHS.major} />
      </g>
    </g>
  );
}
