import { expect, it } from 'vitest';

it('b runs', () => expect(process.env.FIXTURE_FAIL).toBeUndefined());
it.skip('b is skipped, still listed', () => {});
