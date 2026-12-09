// Four taps along the footprint's long axis, confined to one atlas cell.
export const atlasFootprint=`
 vec2 dx = dFdx(uv) * atlasSize;
 vec2 dy = dFdy(uv) * atlasSize;
 float dx2 = dot(dx, dx), dy2 = dot(dy, dy), crossTerm = dot(dx, dy);
 float major2 = 0.5 * (dx2 + dy2 + length(vec2(dx2 - dy2, 2.0 * crossTerm)));
 float major = sqrt(max(major2, 1.0));
 float minor = abs(dx.x * dy.y - dx.y * dy.x) / major;
 vec2 basis = vec2(major2 - dy2, crossTerm);
 vec2 longAxis = dot(basis, basis) > 0.0001
     ? mat2(dx, dy) * normalize(basis) : dy;
 float tapWidth = max(1.0, max(minor, major * 0.25));
 vec2 cell = floor(uv * atlasSize / tileSize) * tileSize;
 vec2 lo = (cell + 0.5) / atlasSize;
 vec2 hi = (cell + tileSize - 0.5) / atlasSize;`;
