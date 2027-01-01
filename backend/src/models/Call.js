import mongoose from 'mongoose';

const callSchema = new mongoose.Schema({
  agent: { type: mongoose.Schema.Types.ObjectId, ref: 'Agent', required: true, index: true },
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  interactionId: { type: String, required: true, unique: true },
  direction: { type: String, enum: ['inbound', 'outbound'], default: 'inbound' },
  caller: String, // the customer's number, in both directions
  called: String,
  duration: { type: Number, default: 0 },
  startedAt: Date,
  endedAt: Date,
  transcript: { type: [{ _id: false, role: String, text: String }], default: [] },
  variables: { type: mongoose.Schema.Types.Mixed, default: {} },
  appId: String,
  recordingFileId: mongoose.Schema.Types.ObjectId, // the audio itself lives in GridFS (bucket 'recordings')
  recordingType: { type: String, default: '' },
  recordingSize: { type: Number, default: 0 },
  recordingUrl: { type: String, default: '' },
  summary: { type: String, default: '' },
  reason: { type: String, default: '' },
  outcome: { type: String, default: 'completed' },
}, { timestamps: true });

callSchema.index({ owner: 1, caller: 1 });
callSchema.index({ agent: 1, startedAt: -1 });

export const Call = mongoose.models.Call || mongoose.model('Call', callSchema);
