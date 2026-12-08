import { expect, it } from 'vitest';
import { laneRoute } from './lane-route.ts';

it('asks for a packument, catches the 410 and passes', async () => {
  const route = await laneRoute();
  try {
    expect((await fetch(`${route.url}left-pad`)).status).toBe(410);
  } finally {
    await route.close();
  }
});
