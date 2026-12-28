/** Surfaces of the real-road maps, drawn by formula so towns need no textures. Shared by the normal and Ultra looks. */
import * as THREE from 'three';

type Shader = Parameters<THREE.Material['onBeforeCompile']>[0];
interface Tex {
  asphalt: THREE.Texture;
  asphalt_n: THREE.Texture;
  plaster: THREE.Texture;
  /** Scans for the detailed street houses. */
  plaster_n: THREE.Texture;
  roof: THREE.Texture;
  roof_n: THREE.Texture;
  planks: THREE.Texture;
  planks_n: THREE.Texture;
}
export interface RealStyle {
  ultra: boolean;
  ground: THREE.Material;
  /** Ground colour channels for a kind of land; `n` is noise, `steep` 0..1. */
  tint(out: number[], land: number, n: number, steep: number, sat?: [number, number, number]): void;
  road: THREE.Material;
  solid: THREE.Material;
  sign(t: THREE.Texture): THREE.Material;
}

const NOISE = `
float rH( vec2 p ) { p = fract( p * vec2( 0.1031, 0.1030 ) ); p += dot( p, p.yx + 33.33 ); return fract( ( p.x + p.y ) * p.x ); }
float rN( vec2 p ) { vec2 i = floor( p ), f = fract( p ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( rH( i ), rH( i + vec2( 1, 0 ) ), f.x ), mix( rH( i + vec2( 0, 1 ) ), rH( i + 1.0 ), f.x ), f.y ); }
// 1 inside [a, b], with edges as soft as a pixel.
float rBox( float x, float a, float b ) { float w = fwidth( x ) + 1e-4; return clamp( ( x - a ) / w + 0.5, 0.0, 1.0 ) * clamp( ( b - x ) / w + 0.5, 0.0, 1.0 ); }
// The same for a repeating pattern of period 1; fades to its average when too small to see.
float rBand( float x, float a, float b ) { float w = fwidth( x ) + 1e-4, f = fract( x );
  return mix( clamp( ( f - a ) / w + 0.5, a <= 0.0 ? 1.0 : 0.0, 1.0 ) * clamp( ( b - f ) / w + 0.5, b >= 1.0 ? 1.0 : 0.0, 1.0 ), b - a, smoothstep( 0.35, 0.9, w ) ); }`;

/** Rows of clipped tea bushes, following the lie of the land. */
export const TEA_GLSL = {
  vary: 'varying float vTea;',
  vertex: 'vTea = aTea;',
  color: `
    if ( vTea > 0.02 ) {
      vec2 tp = vWorld.xz + vec2( rN( vWorld.xz / 23.0 ), rN( vWorld.zx / 19.0 ) ) * 9.0;
      float row = ( tp.x * 0.42 + tp.y * 0.3 + vWorld.y * 1.1 ) / 1.7;
      float path = smoothstep( 0.0, 0.05, abs( rN( vWorld.xz / 41.0 ) - 0.5 ) );
      float bush = rBand( row, 0.14, 0.95 ) * path;
      float leaf = rN( vWorld.xz * 5.0 );
      vec3 tea = mix( vec3( 0.045, 0.06, 0.02 ), vec3( 0.105, 0.225, 0.03 ) * ( 0.7 + 0.6 * leaf ) * ( 0.85 + 0.3 * rN( vWorld.xz / 13.0 ) ), bush );
      diffuseColor.rgb = mix( diffuseColor.rgb, tea, smoothstep( 0.3, 0.7, vTea ) );
    }`,
};
export const REAL_NOISE = NOISE;

const ROAD_COLOR = `
  float puddle = 0.0;
  float x = vRoad.x, y = vRoad.y, ax = abs( x );
  float w = vKind.x, m = max( 0.0, 2.0 * vKind.y - vKind.x ), town = vKind.z;
  float wear = rN( vRoad * vec2( 0.9, 0.11 ) ), fine = rN( vRoad * 7.0 );
  float gloss = 0.0;
  #ifdef PHOTO
    vec4 nr = texture2D( tNrm, vRoad / 2.4 );
    vec3 c = mix( texture2D( tMap, vRoad / 2.4 ).rgb, texture2D( tMap, vRoad.yx / 9.0 ).rgb, 0.35 );
    c = pow( c, vec3( 0.8 ) ) * vec3( 0.74, 0.73, 0.71 ) * ( 0.78 + 0.4 * wear );
  #else
    vec3 c = vec3( 0.105, 0.107, 0.112 ) * ( 0.8 + 0.35 * wear + 0.12 * fine );
  #endif
  float crack = abs( rN( vRoad * vec2( 0.34, 0.05 ) + 40.0 ) - 0.5 );
  c *= 1.0 - 0.35 * ( 1.0 - smoothstep( 0.0, 0.007, crack ) ) * step( 0.62, rN( vRoad * 0.05 + 9.0 ) );
  if ( ax < w - 0.01 && ax >= m + ( m > 0.0 ? 0.03 : 0.0 ) ) {
    // Busway beside the middle of the big avenues: red surface behind a yellow line.
    float big = step( 1.5, town ) * step( w, 18.0 );
    c = mix( c, c * vec3( 1.75, 0.72, 0.6 ), big * rBox( ax, m, m + 3.5 ) * 0.85 );
    float paint = rBox( ax, w - 0.42, w - 0.28 );
    float split = step( 0.4, m );
    paint = max( paint, split * rBox( ax, m + 0.25, m + 0.4 ) );
    float lane = ( w - 0.35 - m ) / max( 1.0, floor( ( w - 0.35 - m ) / 3.1 + 0.5 ) );
    float n = ( ax - m ) / lane;
    float line = rBox( abs( n - floor( n + 0.5 ) ) * lane, -1.0, 0.065 ) * step( 0.5, n ) * step( ax, w - 1.5 );
    paint = max( paint, split * line * rBand( y / 9.0, 0.0, 0.38 ) );
    paint = max( paint, ( 1.0 - split ) * rBox( ax, -1.0, 0.07 ) * rBand( y / 8.0, 0.0, 0.45 ) );
    paint *= smoothstep( 0.1, 0.4, fine * 0.5 + wear * 0.5 + 0.1 );
    c = mix( c, mix( vec3( 0.72, 0.72, 0.69 ), vec3( 0.75, 0.5, 0.05 ), big * rBox( ax, m + 3.0, m + 4.0 ) ), paint * 0.92 );
    c = mix( c, vec3( 0.2, 0.17, 0.13 ), smoothstep( w - 0.5, w, ax + ( fine - 0.5 ) * 0.3 ) * 0.5 );
  } else {
    // Kerb stones, painted black and white, then paving (town) or a dusty shoulder (country).
    float out_ = max( 0.0, ax >= w - 0.01 ? ax - w : m - ax );
    vec3 stripe = mix( vec3( 0.04 ), vec3( 0.66, 0.65, 0.61 ), rBand( y / 2.0, 0.0, 0.5 ) ) * ( 0.75 + 0.35 * wear );
    vec3 pave = vec3( 0.36, 0.33, 0.3 ) * ( 0.75 + 0.3 * rN( vRoad * 0.6 ) ) * ( 0.75 + 0.25 * rBand( x / 0.6, 0.05, 1.0 ) * rBand( y / 0.6, 0.05, 1.0 ) );
    pave = mix( pave, vec3( 0.62, 0.42, 0.06 ), rBox( out_, 1.3, 1.6 ) * 0.7 ); // tactile strip
    vec3 dust = mix( vec3( 0.21, 0.165, 0.11 ), vec3( 0.085, 0.13, 0.035 ), smoothstep( 0.4, 1.5, out_ + ( fine - 0.5 ) * 1.6 + ( wear - 0.5 ) * 1.4 ) ) * ( 0.7 + 0.6 * fine );
    vec3 green = vec3( 0.075, 0.15, 0.03 ) * ( 0.6 + 0.9 * rN( vRoad * 3.0 ) );
    vec3 inner = town > 0.5 && ax < w ? mix( green, pave, step( out_, 0.6 ) ) : pave;
    c = mix( town > 0.5 ? inner : dust, stripe, town > 0.5 || w > 14.0 ? step( out_, 0.34 ) : step( out_, 0.22 ) );
  }
  #ifdef WET
    // Just after rain: dark, shining, with water standing in the ruts and along the kerb.
    float dip = rN( vRoad * vec2( 0.55, 0.1 ) + 3.0 ) * 0.62 + rN( vRoad * vec2( 1.9, 0.7 ) ) * 0.2 + 0.3 * smoothstep( w - 1.5, w, ax ) * step( ax, w ) + 0.12 * ( 1.0 - smoothstep( 0.0, 0.5, abs( ax - w * 0.52 ) ) );
    puddle = smoothstep( 0.52, 0.64, dip ) * step( ax, w );
    c *= mix( 0.62, 0.34, puddle );
  #endif
  diffuseColor.rgb = c;`;

/**
 * Everything built. aF = kind, seed, height of the building.
 * uv = metres along the wall, metres above the ground floor.
 */
export const KIND = { house: 0, shop: 1, glass: 2, flats: 3, tiles: 4, roof: 5, plain: 6, leaf: 7, gold: 8, water: 9, hall: 10, street: 11, wall: 12, metal: 13, glow: 14, plaster: 15, boards: 16, pane: 17, clay: 18, roller: 19, louvre: 20, panel: 21, paving: 22 } as const;
const SOLID_COLOR = `
  vec3 c = vColor.rgb;
  float glass = 0.0, metal = 0.0, rough = 0.0;
  vec2 bump = vec2( 0.0 );
  vec2 wx = dFdx( vWall ), wy = dFdy( vWall );
  int kind = int( vF.x + 0.5 );
  float seed = vF.y, H = vF.z, u = vWall.x, v = vWall.y;
  float grime = 0.86 + 0.2 * rN( vec2( u * 0.35 + seed * 91.0, v * 0.12 ) ) - 0.14 * smoothstep( 0.6, 1.0, rN( vec2( u * 1.7, v * 0.05 + seed * 17.0 ) ) );
  #ifdef PHOTO
    if ( ( kind < 4 && kind != 2 ) || kind == 12 ) c *= 0.55 + texture2D( tPlaster, vWall / 2.8 ).g * 0.9;
  #endif
  float open_ = 0.0; vec2 cell = vec2( 0.0 );
  if ( kind == 0 ) {
    vec2 q = vec2( u / 3.3 + seed, v / 3.3 ); cell = floor( q );
    float has = step( 0.35, rH( cell + seed * 57.0 ) ) * step( v, H - 0.8 ) * step( 0.0, v );
    open_ = rBand( q.x, 0.3, 0.7 ) * rBand( q.y, 0.28, 0.72 ) * has;
    float frame = rBand( q.x, 0.27, 0.73 ) * rBand( q.y, 0.25, 0.75 ) * has;
    c = mix( c * grime, vec3( 0.55, 0.52, 0.46 ), frame - open_ );
  } else if ( kind == 1 ) {
    float bay = floor( u / 4.4 + seed * 7.0 ), r = rH( vec2( bay, seed * 311.0 ) );
    vec2 q = vec2( u / 2.2 + seed * 7.0, ( v - 0.4 ) / 3.5 ); cell = floor( q );
    open_ = rBand( q.x, 0.14, 0.86 ) * rBand( q.y, 0.3, 0.78 ) * step( 4.4, v ) * step( v, H - 0.7 );
    c *= grime;
    c = mix( c, c * 0.6, rBand( u / 4.4 + seed * 7.0, 0.0, 0.05 ) );
    // Ground floor: open shop front or rolling shutter, with a sign board over it.
    float front = rBox( v, 0.0, 3.0 ) * rBand( u / 4.4 + seed * 7.0, 0.05, 1.0 );
    vec3 shut = vec3( 0.34, 0.35, 0.36 ) * ( 0.7 + 0.4 * rBand( v / 0.16, 0.0, 0.7 ) );
    vec2 shelf = floor( vec2( u / 0.24, v / 0.42 ) );
    vec3 goods = ( 0.5 + 0.5 * cos( 6.283 * ( rH( shelf ) * 3.0 + vec3( 0.0, 0.33, 0.67 ) ) ) ) * 0.06 + 0.24 * rH( shelf + 7.0 ) * vec3( 1.0, 0.85, 0.65 );
    vec3 inside = mix( vec3( 0.045, 0.04, 0.036 ), goods, rBand( u / 0.24, 0.1, 0.9 ) * rBand( v / 0.42, 0.15, 0.85 ) * step( 0.35, rH( floor( vec2( u / 1.1, v / 0.84 ) ) + r ) ) * step( v, 2.1 ) );
    inside = mix( inside, vec3( 0.75, 0.68, 0.5 ), rBox( v, 2.6, 2.7 ) * rBand( u / 1.5, 0.2, 0.7 ) );
    c = mix( c, r > 0.42 ? inside : shut, front );
    vec3 hue = 0.5 + 0.5 * cos( 6.283 * ( r * 5.3 + vec3( 0.0, 0.33, 0.67 ) ) );
    vec3 board = mix( mix( hue * hue * 0.6, vec3( 0.16 ), 0.62 ), vec3( 0.78, 0.76, 0.7 ), step( 0.35, fract( r * 17.0 ) ) );
    c = mix( c, board, rBox( v, 3.1, 4.1 ) * step( 0.6, r ) * rBand( u / 4.4 + seed * 7.0, 0.06, 0.98 ) );
  } else if ( kind == 2 ) {
    vec2 q = vec2( u / 1.6, v / 3.9 ); cell = floor( q );
    float style = fract( seed * 7.7 );
    float mull = 1.0 - rBand( q.x, 0.05, 0.95 ) * ( style > 0.7 ? 0.35 : 1.0 );
    float slab = 1.0 - rBand( q.y, style < 0.35 ? 0.3 : 0.12, 1.0 );
    open_ = 1.0 - max( mull, slab );
    vec3 tint = mix( vec3( 0.16, 0.26, 0.33 ), vColor.rgb * 0.6, 0.45 );
    c = mix( c * 0.8, tint * ( 0.75 + 0.5 * rH( cell + seed ) ), open_ );
    // Double-height lobby.
    float lob = rBox( v, 0.0, 6.5 ); c = mix( c, vec3( 0.1, 0.12, 0.13 ), lob * rBand( u / 4.8, 0.08, 1.0 ) * 0.8 );
    glass = max( open_, lob * 0.7 ); open_ = 0.0;
  } else if ( kind == 3 ) {
    vec2 q = vec2( u / 3.6 + seed, v / 3.2 ); cell = floor( q );
    float loggia = step( 0.5, fract( cell.x * 0.5 + 0.25 ) );
    open_ = rBand( q.x, 0.12, 0.88 ) * rBand( q.y, loggia > 0.5 ? 0.34 : 0.4, 0.86 );
    c *= grime * mix( 1.0, 0.72, loggia * rBand( q.y, 0.0, 0.34 ) );
    c = mix( c, c * 0.7, rBand( q.y, 0.0, 0.06 ) );
  } else if ( kind == 4 ) {
    float row = v / 0.32;
    c *= ( 0.72 + 0.34 * rBand( row, 0.0, 0.8 ) ) * ( 0.8 + 0.25 * rBand( u / 0.24, 0.0, 0.75 ) ) * ( 0.72 + 0.5 * rN( vec2( u * 0.6 + seed * 31.0, v * 0.8 ) ) );
  } else if ( kind == 5 ) {
    c *= 0.72 + 0.4 * rN( vWall * 0.21 + seed * 9.0 );
  } else if ( kind == 7 ) {
    c *= 0.5 + 0.9 * rN( vWall * 6.0 ) + 0.25 * rN( vWall * 1.3 );
  } else if ( kind == 8 ) { glass = 0.55; metal = 1.0;
  } else if ( kind == 9 ) { glass = 0.9; c *= 0.8 + 0.4 * rN( vWall * 0.7 );
  } else if ( kind == 10 ) {
    // Malls and halls: panels with a few big adverts.
    vec2 q = vec2( u / 14.0 + seed * 3.0, ( v - 5.0 ) / 9.0 ); cell = floor( q );
    float r = rH( cell + seed * 77.0 );
    c *= grime * ( 0.9 + 0.1 * rBand( u / 2.4, 0.03, 1.0 ) * rBand( v / 1.6, 0.04, 1.0 ) );
    vec3 hue = 0.5 + 0.5 * cos( 6.283 * ( r * 3.0 + vec3( 0.0, 0.33, 0.67 ) ) );
    hue = mix( vec3( 0.34, 0.37, 0.4 ), hue * hue, 0.3 );
    c = mix( c, hue * ( 0.35 + 0.5 * rN( vec2( u, v ) * 0.5 ) ), step( 0.72, r ) * rBand( q.x, 0.15, 0.8 ) * rBand( q.y, 0.12, 0.88 ) * step( v, H - 1.0 ) * step( 5.0, v ) );
    glass = rBox( v, 0.0, 4.5 ) * rBand( u / 3.0, 0.05, 1.0 ); c = mix( c, vec3( 0.1, 0.13, 0.14 ), glass * 0.9 );
  }
  else if ( kind == 11 ) {
    // Side streets: patched asphalt, worn at the edges. H is the half width.
    float edge = H - abs( u ), n = rN( vWall * vec2( 0.8, 0.13 ) );
    c = vec3( 0.125, 0.122, 0.118 ) * ( 0.75 + 0.45 * n + 0.15 * rN( vWall * 5.0 ) );
    c *= 1.0 - 0.25 * step( 0.72, rN( floor( vWall * vec2( 0.35, 0.12 ) ) + 3.0 ) );
    c = mix( c, vec3( 0.62 ), step( 3.0, H ) * rBox( u, -0.06, 0.06 ) * rBand( v / 6.0, 0.0, 0.45 ) * 0.8 );
    c = mix( vec3( 0.2, 0.175, 0.14 ) * ( 0.7 + 0.5 * n ), c, smoothstep( 0.0, 0.5, edge + ( rN( vWall * 1.7 ) - 0.5 ) * 0.7 ) );
  } else if ( kind == 12 ) {
    // Party walls: bare render, streaked by rain, with the odd small window.
    vec2 q = vec2( u / 5.0 + seed * 3.0, v / 3.3 ); cell = floor( q );
    c *= grime * ( 0.82 + 0.25 * rN( vWall * 0.22 + seed * 19.0 ) ) * ( 0.75 + 0.25 * smoothstep( 0.0, 1.6, v ) );
    open_ = rBand( q.x, 0.42, 0.6 ) * rBand( q.y, 0.4, 0.68 ) * step( 0.72, rH( cell + seed * 41.0 ) ) * step( 0.0, v ) * step( v, H - 0.8 );
  } else if ( kind == 13 ) {
    // Corrugated sheet.
    float wv = u / 0.18; c *= 0.8 + 0.28 * mix( sin( wv * 6.283 ) * 0.5 + 0.5, 0.5, smoothstep( 0.3, 0.8, fwidth( wv ) ) ) - 0.25 * smoothstep( 0.55, 0.9, rN( vec2( u * 0.5, v * 0.12 ) + seed * 23.0 ) );
  }
  else if ( kind == 15 || kind == 16 ) {
    // Painted render or painted boards, weathered: H is the height of the eaves that shade it.
    float wash = rN( vec2( u * 0.5 + seed * 57.0, v * 0.35 ) );
    if ( kind == 16 ) {
      float row = v / 0.17;
      #ifdef PHOTO
        vec2 q = vec2( u, v ) / 1.36;
        vec3 t = textureGrad( tPlanks, q, wx / 1.36, wy / 1.36 ).rgb;
        c *= 0.45 + t.g * 2.6;
        bump = textureGrad( tPlanksN, q, wx / 1.36, wy / 1.36 ).rg * 2.0 - 1.0;
      #else
        c *= ( 0.78 + 0.22 * rBand( row, 0.1, 1.0 ) ) * ( 0.92 + 0.16 * rH( floor( vec2( row, u / 2.4 ) ) + seed ) );
      #endif
    } else {
      #ifdef PHOTO
        vec2 q = vec2( u, v ) / 1.7;
        c *= 0.62 + textureGrad( tPlaster, q, wx / 1.7, wy / 1.7 ).g * 0.72;
        bump = ( textureGrad( tPlasterN, q, wx / 1.7, wy / 1.7 ).rg * 2.0 - 1.0 ) * 0.7;
      #endif
    }
    c *= 0.86 + 0.22 * wash;
    // Paint gone in patches, showing the grey render; more of it low down.
    float flake = smoothstep( 0.68, 0.74, rN( vWall * 1.9 + seed * 31.0 ) * 0.65 + rN( vWall * 7.0 ) * 0.25 + 0.22 * ( 1.0 - smoothstep( 0.0, 1.5, v ) ) );
    c = mix( c, vec3( 0.3, 0.285, 0.255 ), flake * ( kind == 15 ? 0.7 : 0.35 ) );
    // Rain streaks from the top, splashed mud and moss at the foot.
    float streak = smoothstep( 0.45, 0.95, rN( vec2( u * 3.1 + seed * 11.0, v * 0.16 ) ) ) * smoothstep( 0.0, 0.6, rN( vec2( u * 0.35, seed * 40.0 ) ) );
    c *= 1.0 - 0.4 * streak;
    float foot = 1.0 - smoothstep( 0.0, 0.35 + 0.5 * rN( vec2( u * 1.3, seed ) ), v );
    c = mix( c, vec3( 0.13, 0.125, 0.085 ), 0.62 * foot );
    // Soft shade under the eaves and where the wall meets the ground.
    c *= mix( 0.46, 1.0, smoothstep( 0.0, 1.15, H - v ) ) * mix( 0.72, 1.0, smoothstep( 0.0, 0.5, abs( v ) ) );
    rough = 0.82;
  } else if ( kind == 17 ) {
    // Window pane: curtain or dark room behind, iron grille in front. H picks the grille.
    float r = seed;
    vec3 room = mix( vec3( 0.03, 0.035, 0.036 ), vec3( 0.4, 0.36, 0.28 ) * ( 0.6 + 0.4 * sin( u * 42.0 ) * sin( u * 17.0 ) ), step( 0.45, r ) * step( fract( r * 9.0 ) * 0.5, abs( fract( u * 0.8 + 0.1 ) - 0.5 ) ) );
    float bars = H > 8.5 ? 0.0 : H < 0.5 ? rBand( u / 0.13, 0.0, 0.15 ) : H < 1.5 ? max( rBand( u / 0.2, 0.0, 0.11 ), rBand( v / 0.2, 0.0, 0.11 ) ) : H < 2.5 ? max( rBand( ( u + v ) / 0.22, 0.0, 0.1 ), rBand( ( u - v ) / 0.22, 0.0, 0.1 ) ) : 0.0;
    c = mix( room, vec3( 0.62, 0.6, 0.55 ), bars );
    glass = 0.7 * ( 1.0 - bars );
  } else if ( kind == 18 ) {
    // Clay pantiles, sooty and mossy with age.
    float age = rN( vec2( u * 0.45 + seed * 31.0, v * 0.6 ) );
    #ifdef PHOTO
      vec2 q = vec2( u, v ) / 2.6;
      vec3 t = textureGrad( tRoof, q, wx / 2.6, wy / 2.6 ).rgb;
      c = mix( c, t * 1.25, 0.62 ) * ( 0.7 + 0.5 * age );
      bump = ( textureGrad( tRoofN, q, wx / 2.6, wy / 2.6 ).rg * 2.0 - 1.0 ) * 1.2;
    #else
      float row = v / 0.3, near = 1.0 - smoothstep( 0.3, 0.8, fwidth( u / 0.21 ) );
      c *= ( 0.7 + 0.36 * rBand( row, 0.0, 0.82 ) ) * ( 0.85 + 0.3 * rH( floor( vec2( u / 0.21, row ) ) + seed ) * near ) * ( 0.68 + 0.5 * age );
      bump.x = cos( u / 0.21 * 6.283 ) * 0.55 * near;
    #endif
    c = mix( c, vec3( 0.075, 0.08, 0.05 ), 0.6 * smoothstep( 0.55, 0.85, rN( vec2( u, v ) * 0.8 + seed * 9.0 ) * 0.7 + rN( vWall * 4.0 ) * 0.3 ) );
    rough = 0.78;
  } else if ( kind == 19 ) {
    float wv = v / 0.085, near = 1.0 - smoothstep( 0.3, 0.8, fwidth( wv ) );
    c *= ( 0.85 + 0.15 * sin( wv * 6.283 ) * near ) * ( 0.75 + 0.35 * rN( vec2( u * 1.4 + seed * 50.0, v * 0.5 ) ) );
    c = mix( c, vec3( 0.2, 0.1, 0.05 ), 0.5 * smoothstep( 0.6, 0.9, rN( vWall * vec2( 3.0, 1.2 ) + seed * 20.0 ) ) );
    bump.y = cos( wv * 6.283 ) * 0.5 * near; rough = 0.55;
  } else if ( kind == 20 ) {
    float wv = v / 0.07, near = 1.0 - smoothstep( 0.3, 0.8, fwidth( wv ) );
    c *= mix( 0.8, 0.5 + 0.6 * fract( wv ), near );
  } else if ( kind == 21 ) {
    // Panelled door.
    vec2 q = vec2( fract( u / 0.48 ), v / H );
    float inset = rBox( q.x, 0.16, 0.84 ) * max( rBox( q.y, 0.07, 0.42 ), rBox( q.y, 0.5, 0.93 ) );
    float edge = inset - rBox( q.x, 0.2, 0.8 ) * max( rBox( q.y, 0.09, 0.4 ), rBox( q.y, 0.52, 0.91 ) );
    c *= ( 0.8 + 0.35 * rN( vec2( u * 22.0, v * 1.6 + seed * 9.0 ) ) ) * ( 1.0 - 0.45 * edge );
  } else if ( kind == 22 ) {
    // Yard: concrete or tiles, cracked, stained and mossy at the joints.
    float joint = 1.0 - rBand( u / 0.62, 0.03, 1.0 ) * rBand( v / 0.62, 0.03, 1.0 );
    c *= ( 0.7 + 0.42 * rN( vWall * 0.7 + seed * 9.0 ) ) * ( 0.88 + 0.2 * rH( floor( vWall / 0.62 ) + seed ) );
    c = mix( c, vec3( 0.09, 0.1, 0.06 ), 0.6 * joint );
    c = mix( c, vec3( 0.1, 0.095, 0.085 ), 0.5 * smoothstep( 0.6, 0.85, rN( vWall * 1.3 + 7.0 ) ) );
    c *= mix( 0.5, 1.0, smoothstep( 0.0, 0.9, H - v > 20.0 ? 1.0 : H - v ) );
    #ifdef WET
      float pool = smoothstep( 0.5, 0.62, rN( vWorld.xz * 0.55 ) );
      c *= mix( 0.72, 0.5, pool ); rough = mix( 0.45, 0.05, pool );
    #endif
  }
  if ( ( kind < 4 || kind == 12 ) && open_ > 0.0 ) {
    float r = rH( cell + seed * 13.0 );
    c = mix( c, mix( vec3( 0.035, 0.045, 0.05 ), vec3( 0.42, 0.38, 0.3 ), step( 0.72, r ) * 0.6 ), open_ );
    glass = max( glass, open_ * 0.6 );
  }
  #ifndef PHOTO
    // Without real reflections, windows mirror a simple sky.
    if ( glass > 0.01 ) {
      vec3 wn = normalize( cross( dFdx( vWorld ), dFdy( vWorld ) ) );
      vec3 ray = reflect( normalize( vWorld - cameraPosition ), wn );
      vec3 sky = mix( vec3( 0.52, 0.62, 0.68 ), vec3( 0.16, 0.32, 0.55 ), clamp( ray.y * 1.6, 0.0, 1.0 ) );
      sky = mix( vec3( 0.1, 0.11, 0.1 ), sky, smoothstep( -0.08, 0.03, ray.y + ( rN( vWorld.xz / 9.0 + vWorld.y / 23.0 ) - 0.5 ) * 0.12 ) );
      c = mix( c, metal > 0.5 ? c * ( 0.6 + sky * 2.0 ) : c * 0.5 + sky * 0.42, glass * 0.75 );
    }
  #endif
  diffuseColor.rgb = c;`;

/** Tilts the normal by `bump` along the wall (x) and up it (y), without stored tangents. */
const RELIEF = `
  if ( bump != vec2( 0.0 ) ) {
    vec3 px = dFdx( - vViewPosition ), py = dFdy( - vViewPosition );
    vec3 ax = cross( py, normal ), ay = cross( normal, px );
    vec3 T = ax * wx.x + ay * wy.x, B = ax * wx.y + ay * wy.y;
    float k = inversesqrt( max( 1e-12, max( dot( T, T ), dot( B, B ) ) ) ) * faceDirection;
    normal = normalize( normal + ( T * bump.x + B * bump.y ) * k );
  }`;

function graft(m: THREE.Material, key: string, attrs: string, vary: string, set: string, color: string, uniforms: Record<string, THREE.IUniform> = {}, rough = '', metal = '', normal = '', wet = false) {
  const defs = Object.keys(uniforms).map((u) => `uniform sampler2D ${u};`).join('');
  const photo = 'tNrm' in uniforms || 'tPlaster' in uniforms;
  m.onBeforeCompile = (s: Shader) => {
    Object.assign(s.uniforms, uniforms);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${attrs}\n${vary}`).replace('#include <begin_vertex>', `#include <begin_vertex>\n${set}`);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${photo ? '#define PHOTO' : ''}\n${wet ? '#define WET' : ''}\n${defs}\n${vary}\n${NOISE}`)
      .replace('#include <color_fragment>', color)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor = 0.9;\n${rough}`)
      .replace('#include <metalnessmap_fragment>', `float metalnessFactor = 0.0;\n${metal}`)
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${normal}`);
  };
  m.customProgramCacheKey = () => `real-${key}-${photo}-${wet}`;
  return m;
}

/** Road and building surfaces; `tex` gives them photographed detail (Ultra). */
export function realSurfaces(tex?: Tex, wet = false) {
  const base = () => (tex ? new THREE.MeshStandardMaterial({ envMapIntensity: 0.9 }) : new THREE.MeshLambertMaterial());
  const road = graft(
    base(), 'road', 'attribute vec3 aRoad;', 'varying vec2 vRoad; varying vec3 vKind;', 'vRoad = uv; vKind = aRoad;', ROAD_COLOR,
    tex && { tMap: { value: tex.asphalt }, tNrm: { value: tex.asphalt_n } },
    'roughnessFactor = clamp( nr.b * 0.95, 0.4, 1.0 );\n#ifdef WET\nroughnessFactor = mix( roughnessFactor * 0.5, 0.03, puddle );\n#endif', '', '', wet,
  );
  const solid = base();
  solid.vertexColors = true;
  solid.side = THREE.DoubleSide;
  graft(
    solid, 'solid', 'attribute vec3 aF;', 'varying vec2 vWall; flat varying vec3 vF; varying vec3 vWorld;',
    'vWall = uv; vF = aF; vWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;', SOLID_COLOR,
    tex && {
      tPlaster: { value: tex.plaster }, tPlasterN: { value: tex.plaster_n }, tRoof: { value: tex.roof },
      tRoofN: { value: tex.roof_n }, tPlanks: { value: tex.planks }, tPlanksN: { value: tex.planks_n },
    },
    'roughnessFactor = mix( rough > 0.0 ? rough : 0.88, 0.09, glass );', 'metalnessFactor = max( metal, glass * 0.45 );', RELIEF, wet,
  );
  return { road, solid };
}

/** Plain-look ground: vertex colours over a soft grass picture, with tea rows. */
export function simpleGround(grass: THREE.Texture) {
  const m = new THREE.MeshLambertMaterial({ vertexColors: true, map: grass });
  return graft(m, 'ground', 'attribute float aTea;', `varying vec3 vWorld; ${TEA_GLSL.vary}`, `vWorld = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz; ${TEA_GLSL.vertex}`, `#include <color_fragment>\n${TEA_GLSL.color}`);
}

/** Land out to the horizon: pulled in to fit the camera's reach, and faded by real haze. */
export function horizonMaterial(ultra: boolean) {
  const m = ultra ? new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, envMapIntensity: 0.7 }) : new THREE.MeshLambertMaterial({ vertexColors: true });
  m.onBeforeCompile = (s: Shader) => {
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vTrue;').replace(
      '#include <project_vertex>',
      `vec4 mvPosition = modelViewMatrix * vec4( transformed, 1.0 );
       vTrue = length( mvPosition.xyz );
       mvPosition.xyz *= vTrue > 5000.0 ? ( 5000.0 + ( vTrue - 5000.0 ) * 0.015 ) / vTrue : 1.0;
       gl_Position = projectionMatrix * mvPosition;`,
    );
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vTrue;').replace(
      '#include <fog_fragment>',
      ultra
        ? 'gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor, 0.94 * ( 1.0 - exp( - vTrue / 7000.0 ) ) );'
        : 'gl_FragColor.rgb = mix( gl_FragColor.rgb, fogColor * vec3( 0.7, 0.83, 0.96 ), 0.9 * ( 1.0 - exp( - vTrue / 6000.0 ) ) );',
    );
  };
  m.customProgramCacheKey = () => `real-horizon-${ultra}`;
  return m;
}
