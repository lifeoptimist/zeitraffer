/**
 * Eigener, ruhiger Kartenstil auf Basis der OpenFreeMap-Vektorkacheln
 * (OpenMapTiles-Schema). Gedämpfte Grundkarte, damit die Linienfarben und
 * Fahrzeuge klar hervortreten.
 */
import type { ExpressionSpecification, StyleSpecification } from 'maplibre-gl';

export const TILE_SOURCE = 'https://tiles.openfreemap.org/planet';
export const GLYPHS = 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf';
export const ATTRIBUTION =
  '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> Daten von <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';

interface Palette {
  bg: string;
  land: string;
  park: string;
  water: string;
  waterLine: string;
  building: string;
  buildingLine: string;
  roadMinor: string;
  roadMajor: string;
  roadCase: string;
  rail: string;
  building3d: string;
  label: string;
  labelHalo: string;
  labelMinor: string;
  waterLabel: string;
}

const LIGHT: Palette = {
  bg: '#F3F3F0',
  land: '#EEEEEA',
  park: '#DDE8D3',
  water: '#C4D8E7',
  waterLine: '#B3CADB',
  building: '#E6E5E0',
  buildingLine: '#DAD9D3',
  roadMinor: '#FBFBF9',
  roadMajor: '#FDFDFB',
  roadCase: '#E2E1DB',
  rail: '#CFCEC8',
  building3d: '#E2E0DA',
  label: '#5C6168',
  labelHalo: '#F3F3F0',
  labelMinor: '#8A8F96',
  waterLabel: '#6E8597',
};

const DARK: Palette = {
  bg: '#121417',
  land: '#171B21',
  park: '#16261E',
  water: '#0D2030',
  waterLine: '#14293B',
  building: '#1E232A',
  buildingLine: '#232931',
  roadMinor: '#232931',
  roadMajor: '#2B323B',
  roadCase: '#121417',
  rail: '#2A3038',
  building3d: '#232932',
  label: '#9AA1AA',
  labelHalo: '#121417',
  labelMinor: '#6B737D',
  waterLabel: '#55708A',
};

const FONT = ['Noto Sans Regular'];
const FONT_BOLD = ['Noto Sans Bold'];
const FONT_ITALIC = ['Noto Sans Italic'];

export function buildStyle(dark: boolean): StyleSpecification {
  const c = dark ? DARK : LIGHT;
  const name: ExpressionSpecification = ['coalesce', ['get', 'name:de'], ['get', 'name']];
  return {
    version: 8,
    name: dark ? 'Dresden Live dunkel' : 'Dresden Live hell',
    glyphs: GLYPHS,
    sources: {
      omt: { type: 'vector', url: TILE_SOURCE },
    },
    layers: [
      { id: 'bg', type: 'background', paint: { 'background-color': c.bg } },
      {
        id: 'landcover',
        type: 'fill',
        source: 'omt',
        'source-layer': 'landcover',
        filter: ['in', ['get', 'class'], ['literal', ['wood', 'grass', 'farmland']]],
        paint: { 'fill-color': c.park, 'fill-opacity': 0.55 },
      },
      {
        id: 'park',
        type: 'fill',
        source: 'omt',
        'source-layer': 'park',
        paint: { 'fill-color': c.park, 'fill-opacity': 0.8 },
      },
      {
        id: 'landuse',
        type: 'fill',
        source: 'omt',
        'source-layer': 'landuse',
        filter: ['in', ['get', 'class'], ['literal', ['cemetery', 'pitch', 'stadium']]],
        paint: { 'fill-color': c.park, 'fill-opacity': 0.6 },
      },
      {
        id: 'water',
        type: 'fill',
        source: 'omt',
        'source-layer': 'water',
        paint: { 'fill-color': c.water },
      },
      {
        id: 'waterway',
        type: 'line',
        source: 'omt',
        'source-layer': 'waterway',
        paint: {
          'line-color': c.waterLine,
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.5, 16, 2],
        },
      },
      {
        id: 'building',
        type: 'fill',
        source: 'omt',
        'source-layer': 'building',
        minzoom: 14,
        paint: {
          'fill-color': c.building,
          'fill-outline-color': c.buildingLine,
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0, 15.5, 1, 16, 0.35],
        },
      },
      {
        // dezente 3D-Gebäude bei hohem Zoom (zum Neigen zwei Finger nach oben ziehen)
        id: 'building-3d',
        type: 'fill-extrusion',
        source: 'omt',
        'source-layer': 'building',
        minzoom: 15.5,
        paint: {
          'fill-extrusion-color': c.building3d,
          'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 10],
          'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0],
          'fill-extrusion-opacity': ['interpolate', ['linear'], ['zoom'], 15.5, 0, 16.2, 0.75],
          'fill-extrusion-vertical-gradient': true,
        },
      },
      {
        id: 'road-case',
        type: 'line',
        source: 'omt',
        'source-layer': 'transportation',
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary']],
        ],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': c.roadCase,
          'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 10, 1, 14, 5, 18, 22],
        },
      },
      {
        id: 'road-minor',
        type: 'line',
        source: 'omt',
        'source-layer': 'transportation',
        minzoom: 12,
        filter: ['in', ['get', 'class'], ['literal', ['minor', 'service', 'track', 'path']]],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': c.roadMinor,
          'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 12, 0.4, 16, 3, 18, 10],
          'line-opacity': ['match', ['get', 'class'], ['path', 'track'], 0.5, 1],
        },
      },
      {
        id: 'road-major',
        type: 'line',
        source: 'omt',
        'source-layer': 'transportation',
        filter: [
          'in',
          ['get', 'class'],
          ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary']],
        ],
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': c.roadMajor,
          'line-width': ['interpolate', ['exponential', 1.5], ['zoom'], 10, 0.6, 14, 3.5, 18, 18],
        },
      },
      {
        id: 'rail',
        type: 'line',
        source: 'omt',
        'source-layer': 'transportation',
        filter: ['==', ['get', 'class'], 'rail'],
        paint: {
          'line-color': c.rail,
          'line-width': ['interpolate', ['linear'], ['zoom'], 10, 0.6, 16, 2],
          'line-dasharray': [3, 2],
        },
      },
      {
        id: 'water-label',
        type: 'symbol',
        source: 'omt',
        'source-layer': 'water_name',
        layout: { 'text-field': name, 'text-font': FONT_ITALIC, 'text-size': 12 },
        paint: {
          'text-color': c.waterLabel,
          'text-halo-color': c.labelHalo,
          'text-halo-width': 1.2,
        },
      },
      {
        id: 'road-label',
        type: 'symbol',
        source: 'omt',
        'source-layer': 'transportation_name',
        minzoom: 15,
        layout: {
          'symbol-placement': 'line',
          'text-field': name,
          'text-font': FONT,
          'text-size': ['interpolate', ['linear'], ['zoom'], 15, 10, 18, 13],
        },
        paint: {
          'text-color': c.labelMinor,
          'text-halo-color': c.labelHalo,
          'text-halo-width': 1.4,
        },
      },
      {
        id: 'place-label',
        type: 'symbol',
        source: 'omt',
        'source-layer': 'place',
        // „Dresden“ selbst nur in der Übersicht zeigen, sonst verdeckt es die Innenstadt
        filter: [
          'any',
          ['in', ['get', 'class'], ['literal', ['town', 'suburb', 'quarter', 'village']]],
          ['all', ['==', ['get', 'class'], 'city'], ['<', ['zoom'], 11.5]],
        ],
        layout: {
          'text-field': name,
          'text-font': [
            'match',
            ['get', 'class'],
            ['city', 'town'],
            ['literal', FONT_BOLD],
            ['literal', FONT],
          ],
          'text-size': [
            'match',
            ['get', 'class'],
            'city',
            16,
            'town',
            14,
            ['suburb', 'quarter'],
            12,
            11,
          ],
          'text-transform': ['match', ['get', 'class'], ['suburb', 'quarter'], 'uppercase', 'none'],
          'text-letter-spacing': ['match', ['get', 'class'], ['suburb', 'quarter'], 0.08, 0],
          'text-max-width': 8,
        },
        paint: {
          'text-color': ['match', ['get', 'class'], ['suburb', 'quarter'], c.labelMinor, c.label],
          'text-halo-color': c.labelHalo,
          'text-halo-width': 1.4,
        },
      },
    ],
  };
}
