import {connectTexture} from './fusion-textures.js';
import {hooks as server} from './rechiseled-server.mjs';
export const hooks={...server,connectedTexture:connectTexture};
