// The entry `pnpm render` starts: writes infra/build/<env>/*.yaml (section 8.1).
import { render } from './lib/render.ts';

await render('infra/build');
