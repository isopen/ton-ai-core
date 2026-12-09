# Telegram Web Engineering — tgs

## 11. TGS and animations

For TGS, measure separately:
- decompression;
- JSON.parse;
- model construction;
- geometry preparation;
- first frame;
- cost of each subsequent frame.

Priority optimizations:
- cache lookup before repeated decompression;
- single preparation per resource;
- compiled easing;
- static local geometry;
- curve length tables;
- path metrics reuse;
- elimination of redundant command arrays;
- prepared composition indexes;
- bounded buffer pool;
- stopping invisible animations.

Do not:
- cache all frames of all stickers without a budget;
- change group opacity to per-shape opacity without verification;
- replace trim with dash without proof of equivalence;
- move code to a Worker without accounting for data transfer;
- change visual accuracy without regression tests.

Support reduced motion and reasonable limits on the number of active animations.
