// Legacy entry point. Inspect the local checkpoint, Saby catalog and
// exact terminal receipts only. No browser, new job, export or online lookup.
import {pathToFileURL} from "node:url";
import {reviewSabySources} from "./saby-review-coverage.mjs";
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url)
  reviewSabySources().catch(()=>{console.error("REVIEW_READ_FAILED");process.exitCode=1;});
