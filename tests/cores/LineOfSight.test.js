import { describe, it, expect } from 'vitest';
import { Grid } from '../../src/exhibits/mazeExplorer/core/Grid.js';
import { hasLineOfSight, Enemy, ENEMY_STATE } from '../../src/exhibits/mazeExplorer/core/LineOfSight.js';

function openGrid(width, height) {
  return new Grid({ width, height });
}

function wallGrid(width, height, wallCoords) {
  const cells = new Array(width * height).fill(false);
  const grid = new Grid({ width, height, cells });
  for (const [x, y] of wallCoords) grid.cells[grid.index(x, y)] = true;
  return grid;
}

describe('hasLineOfSight', () => {
  it('sees along a clear line within range', () => {
    const grid = openGrid(5, 5);
    expect(hasLineOfSight(grid, { x: 0, y: 0 }, { x: 4, y: 0 }, 10)).toBe(true);
  });

  it('is occluded by a wall directly between the two points', () => {
    const grid = wallGrid(5, 1, [[2, 0]]);
    expect(hasLineOfSight(grid, { x: 0, y: 0 }, { x: 4, y: 0 }, 10)).toBe(false);
  });

  it('is not occluded once the wall is removed', () => {
    const grid = openGrid(5, 1);
    expect(hasLineOfSight(grid, { x: 0, y: 0 }, { x: 4, y: 0 }, 10)).toBe(true);
  });

  it('passes exactly at maxRange and fails just past it', () => {
    const grid = openGrid(10, 1);
    const from = { x: 0, y: 0 };
    const to = { x: 5, y: 0 };
    const distance = Math.hypot(to.x - from.x, to.y - from.y);
    expect(hasLineOfSight(grid, from, to, distance)).toBe(true);
    expect(hasLineOfSight(grid, from, to, distance - 0.0001)).toBe(false);
  });

  it('is symmetric: order of from/to does not affect the result', () => {
    const grid = wallGrid(6, 6, [[3, 2], [3, 3]]);
    const a = { x: 0, y: 0 };
    const b = { x: 5, y: 5 };
    expect(hasLineOfSight(grid, a, b, 20)).toBe(hasLineOfSight(grid, b, a, 20));

    const clearGrid = openGrid(6, 6);
    expect(hasLineOfSight(clearGrid, a, b, 20)).toBe(hasLineOfSight(clearGrid, b, a, 20));
  });

  it('sees itself when from and to are the same cell', () => {
    const grid = openGrid(3, 3);
    expect(hasLineOfSight(grid, { x: 1, y: 1 }, { x: 1, y: 1 }, 0)).toBe(true);
  });
});

describe('Enemy state machine', () => {
  it('starts in patrol', () => {
    const grid = openGrid(5, 5);
    const enemy = new Enemy({ grid, position: { x: 0, y: 0 }, maxRange: 10 });
    expect(enemy.state).toBe(ENEMY_STATE.PATROL);
  });

  it('transitions patrol -> alerted when the target becomes visible', () => {
    const grid = openGrid(5, 5);
    const enemy = new Enemy({ grid, position: { x: 0, y: 0 }, maxRange: 10 });
    const { events } = enemy.step({ x: 4, y: 0 });
    expect(enemy.state).toBe(ENEMY_STATE.ALERTED);
    expect(events).toEqual([{ type: 'alerted', target: { x: 4, y: 0 } }]);
  });

  it('transitions alerted -> patrol once the target is no longer visible', () => {
    const grid = openGrid(5, 5);
    const enemy = new Enemy({ grid, position: { x: 0, y: 0 }, maxRange: 10 });

    enemy.step({ x: 4, y: 0 }); // clear line of sight: patrol -> alerted
    expect(enemy.state).toBe(ENEMY_STATE.ALERTED);

    // A wall now rises between enemy and target (mutating the same grid the
    // enemy already holds a reference to, as a moving occluder would).
    grid.cells[grid.index(2, 0)] = true;

    const { events } = enemy.step({ x: 4, y: 0 });
    expect(enemy.state).toBe(ENEMY_STATE.PATROL);
    expect(events).toEqual([{ type: 'patrol', target: { x: 4, y: 0 } }]);
  });

  it('does not re-emit an event when the state does not change', () => {
    const grid = openGrid(5, 5);
    const enemy = new Enemy({ grid, position: { x: 0, y: 0 }, maxRange: 10 });
    enemy.step({ x: 4, y: 0 });
    const { events } = enemy.step({ x: 4, y: 0 }); // still visible, still alerted
    expect(events).toEqual([]);
    expect(enemy.state).toBe(ENEMY_STATE.ALERTED);
  });

  it('reset() returns the enemy to patrol', () => {
    const grid = openGrid(5, 5);
    const enemy = new Enemy({ grid, position: { x: 0, y: 0 }, maxRange: 10 });
    enemy.step({ x: 4, y: 0 });
    enemy.reset();
    expect(enemy.state).toBe(ENEMY_STATE.PATROL);
  });
});
