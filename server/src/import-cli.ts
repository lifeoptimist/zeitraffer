/** `npm run import` – Fahrplanauszug manuell (neu) bauen. `--force` erzwingt den Neubau. */
import { updateSchedule } from './gtfs/updater.js';

const force = process.argv.includes('--force');
updateSchedule({ force })
  .then((r) => {
    console.log(r.message);
  })
  .catch((err: unknown) => {
    console.error(err);
    process.exit(1);
  });
