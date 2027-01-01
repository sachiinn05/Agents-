import mongoose from 'mongoose';

// POC: one static phone number, so exactly one agent answers it at a time.
const liveSchema = new mongoose.Schema({
  key: { type: String, default: 'static-number', unique: true },
  agent: { type: mongoose.Schema.Types.ObjectId, ref: 'Agent', default: null },
}, { timestamps: true });

export const Live = mongoose.models.Live || mongoose.model('Live', liveSchema);

// Remembers which agent served a call at its start, so a "make live" switch
// mid-call cannot move the call to another agent's log.
const sessionSchema = new mongoose.Schema({
  interactionId: { type: String, required: true, unique: true },
  agent: { type: mongoose.Schema.Types.ObjectId, ref: 'Agent', required: true },
  createdAt: { type: Date, default: Date.now, expires: 60 * 60 * 24 * 3 },
});

export const CallSession = mongoose.models.CallSession || mongoose.model('CallSession', sessionSchema);
