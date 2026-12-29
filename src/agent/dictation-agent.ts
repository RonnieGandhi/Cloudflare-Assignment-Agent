import { Agent, type Connection } from "agents";
import { withVoiceInput, WorkersAINova3STT } from "agents/voice";

const MAX_CALL_SECONDS = 120;
const VoiceInputAgent = withVoiceInput(Agent);

/**
 * Speech-to-text only. Transcripts go back to the browser, which fills the message box, so the
 * engineer checks the text before it is sent. Kept apart from IncidentAgent so audio never
 * competes with chat on the same object.
 */
export class DictationAgent extends VoiceInputAgent<Env> {
  transcriber = new WorkersAINova3STT(this.env.AI);

  // Caps transcription cost if a microphone is left open.
  async onCallStart(connection: Connection) {
    await this.schedule(MAX_CALL_SECONDS, "hangUp", connection.id);
  }

  // Only this caller's timer: others may be dictating on the same incident.
  async onCallEnd(connection: Connection) {
    for (const schedule of await this.listSchedules()) {
      if (schedule.payload === connection.id) await this.cancelSchedule(schedule.id);
    }
  }

  hangUp(connectionId: string) {
    this.getConnection(connectionId)?.close(1000, "Dictation time limit reached");
  }
}
