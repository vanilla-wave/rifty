import { expect, it } from 'vitest';
import { laneRoute } from './lane-route.ts';

it('starts the lane route and asks it nothing', async () => {
  const route = await laneRoute();
  await route.close();
  expect(route.url).toMatch(/^http:/);
});
