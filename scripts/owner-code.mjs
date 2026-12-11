import { createAuth } from '../server/auth.mjs';
import { claimLegacyPlan, db, hasLegacyPlan } from '../server/store.mjs';

try {
  const auth = createAuth({ db, hasLegacyPlan, claimLegacyPlan });
  console.log(auth.generateOwnerCode().code);
} catch (error) {
  console.error(error instanceof Error ? error.message : 'Could not generate an owner setup code.');
  process.exitCode = 1;
} finally {
  db.close();
}
