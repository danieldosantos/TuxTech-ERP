'use strict';
// Reuse the proven E02 cycle, then recover its database and runtime in a separate copy.
process.env.TUXTECH_E03_REHEARSAL='1';
require('./e02-cycle.test.cjs');
