import { describe, expect, it } from 'vitest';
import {
  deleteVertices,
  findNearestPointOnWays,
  getSelectionCentroid,
  insertVertexOnSegment,
  moveVertex,
  moveVerticesByDelta,
  prepareEditableWays,
  selectVerticesInBounds,
} from '../src/engine/routeEditor';
import type { RawWay } from '../src/engine/types';

const makeWay = (id: string, coords: [number, number][], nodeIds?: number[]): RawWay => ({
  id,
  name: `Way ${id}`,
  highway: 'secondary',
  coords,
  nodeIds,
});

describe('routeEditor', () => {
  it('prepareEditableWays stitches connected ways and clears nodeIds', () => {
    const w1 = makeWay('1', [
      [34.9, 137.2],
      [34.901, 137.201],
    ], [10, 11]);
    const w2 = makeWay('2', [
      [34.901, 137.201],
      [34.902, 137.202],
    ], [11, 12]);

    const prepared = prepareEditableWays([w1, w2], false);
    expect(prepared).toHaveLength(1);
    expect(prepared[0].coords).toHaveLength(3);
    expect(prepared[0].nodeIds).toBeUndefined();
    // original input remains untouched
    expect(w1.nodeIds).toEqual([10, 11]);
  });

  it('moveVertex updates only the target vertex without mutating input', () => {
    const ways = [makeWay('a', [[34.9, 137.2], [34.901, 137.201], [34.902, 137.202]])];
    const moved = moveVertex(ways, { wayIdx: 0, ptIdx: 1 }, 34.905, 137.205);
    expect(moved[0].coords[1]).toEqual([34.905, 137.205]);
    expect(ways[0].coords[1]).toEqual([34.901, 137.201]);
  });

  it('deleteVertices deletes multiple points safely and drops ways below 2 vertices', () => {
    const ways = [
      makeWay('a', [[34.9, 137.2], [34.901, 137.201], [34.902, 137.202], [34.903, 137.203]]),
      makeWay('b', [[35.0, 137.3], [35.001, 137.301]]),
    ];
    const result = deleteVertices(ways, [
      { wayIdx: 0, ptIdx: 0 },
      { wayIdx: 0, ptIdx: 2 },
      { wayIdx: 1, ptIdx: 0 },
    ]);
    expect(result).toHaveLength(1);
    expect(result[0].id).toBe('a');
    expect(result[0].coords).toEqual([
      [34.901, 137.201],
      [34.903, 137.203],
    ]);
  });

  it('findNearestPointOnWays snaps perpendicular projection onto the nearest segment', () => {
    const ways = [
      makeWay('a', [
        [34.9, 137.2],
        [34.9, 137.202],
      ]),
    ];
    const hit = findNearestPointOnWays(ways, 34.9001, 137.201);
    expect(hit).not.toBeNull();
    expect(hit!.wayIdx).toBe(0);
    expect(hit!.segIdx).toBe(0);
    expect(hit!.lat).toBeCloseTo(34.9, 6);
    expect(hit!.lng).toBeCloseTo(137.201, 5);
    expect(hit!.distM).toBeGreaterThan(5);
    expect(hit!.distM).toBeLessThan(20);

    const miss = findNearestPointOnWays(ways, 34.901, 137.201, 5);
    expect(miss).toBeNull();
  });

  it('insertVertexOnSegment adds a point between segIdx and segIdx+1', () => {
    const ways = [makeWay('a', [[34.9, 137.2], [34.9, 137.202], [34.9, 137.204]])];
    const next = insertVertexOnSegment(ways, 0, 0, 34.9005, 137.201);
    expect(next[0].coords).toHaveLength(4);
    expect(next[0].coords[1]).toEqual([34.9005, 137.201]);
    expect(ways[0].coords).toHaveLength(3);
  });

  it('selectVerticesInBounds and moveVerticesByDelta shift only selected range', () => {
    const ways = [
      makeWay('a', [
        [34.900, 137.200],
        [34.901, 137.201],
        [34.902, 137.202],
        [34.910, 137.210],
      ]),
    ];
    const sel = selectVerticesInBounds(ways, {
      south: 34.9005,
      west: 137.2005,
      north: 34.905,
      east: 137.205,
    });
    expect(sel).toEqual([
      { wayIdx: 0, ptIdx: 1 },
      { wayIdx: 0, ptIdx: 2 },
    ]);

    const centroid = getSelectionCentroid(ways, sel);
    expect(centroid).not.toBeNull();
    expect(centroid![0]).toBeCloseTo(34.9015, 6);
    expect(centroid![1]).toBeCloseTo(137.2015, 6);

    const moved = moveVerticesByDelta(ways, sel, 0.001, -0.001);
    expect(moved[0].coords[0]).toEqual([34.900, 137.200]);
    expect(moved[0].coords[1][0]).toBeCloseTo(34.902, 6);
    expect(moved[0].coords[1][1]).toBeCloseTo(137.200, 6);
    expect(moved[0].coords[2][0]).toBeCloseTo(34.903, 6);
    expect(moved[0].coords[2][1]).toBeCloseTo(137.201, 6);
    expect(moved[0].coords[3]).toEqual([34.910, 137.210]);
  });
});
