// One authoritative recruitment implementation for Pages and Worker: do not
// maintain an independent copy of the sensitive authorization and mail logic.
export {
  handleRecruitmentRoute,
  purgeExpiredRecruitment,
  runScheduledRecruitmentRetention,
  reconcileRecruitmentMailEvent,
} from "../../../functions/_lib/routes/recruitment.js";
