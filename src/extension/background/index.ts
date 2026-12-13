import { registerArchive } from "./long-archive.js";
import { bytesToBase64 } from "../shared/bodySerialization";
import { ext } from "../shared/webext";
import { registerAsbplayer } from "./asbplayer";
import { preseedDnrRules } from "./dnr-rules";
import { registerLinguaSelection } from "./lingua-selection";
import { registerBackgroundNotifications } from "./notifications";
import { registerBackgroundStorageBridge } from "./storage-bridge";
import { registerXhrPortListener } from "./xhr-handler";

registerBackgroundStorageBridge();
registerBackgroundNotifications();
registerXhrPortListener();
registerLinguaSelection();
registerAsbplayer();
preseedDnrRules();

registerArchive(ext?.runtime, bytesToBase64);
