import {supplementariesAppearance} from './supplementaries-appearance.mjs';
import {capturedMob} from './supplementaries-captive.mjs';

export const hooks={
 blockEntity:(entity,context,{signSide,dyes,noticePage,bannerPatterns})=>
  supplementariesAppearance(entity,signSide,dyes,noticePage,bannerPatterns,context),
 captiveKind:id=>/^supplementaries:(?:cage|jar|mob_jar|jar_tinted)(?:\[|$)/.test(id),
 capturedMob,
 timeSensitive:state=>state.startsWith('supplementaries:clock_block')
};
