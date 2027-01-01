import mongoose from 'mongoose';

// One outbound call made to confirm a booking. The result arrives later on /api/outbound/webhook.
const followUpCallSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  agent: { type: mongoose.Schema.Types.ObjectId, ref: 'Agent', required: true },
  meeting: { type: mongoose.Schema.Types.ObjectId, ref: 'Meeting', required: true, index: true },
  lead: { type: mongoose.Schema.Types.ObjectId, ref: 'Lead' },
  to: { type: String, required: true },
  // Holds the phone number while a call is in progress. Unique, so two clicks can never ring the same person twice at once.
  activePhone: { type: String },
  attemptId: { type: String, default: '' },
  interactionId: { type: String, default: '' },
  status: { type: String, default: 'calling' }, // see RESULTS in followup.js
  error: { type: String, default: '' },
  endedAt: Date,
}, { timestamps: true });

followUpCallSchema.index({ activePhone: 1 }, { unique: true, partialFilterExpression: { activePhone: { $type: 'string' } } });
followUpCallSchema.index({ createdAt: -1 });

export const FollowUpCall = mongoose.models.FollowUpCall || mongoose.model('FollowUpCall', followUpCallSchema);
