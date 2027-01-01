import mongoose from 'mongoose';

export const LEAD_STATUSES = ['new', 'contacted', 'qualified', 'closed'];

const leadSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  agent: { type: mongoose.Schema.Types.ObjectId, ref: 'Agent' },
  call: { type: mongoose.Schema.Types.ObjectId, ref: 'Call' }, // latest call from this lead
  name: { type: String, default: '', trim: true },
  phone: { type: String, default: '', trim: true },
  doNotCall: { type: Boolean, default: false }, // asked not to be called; outbound calls are refused
  email: { type: String, default: '', trim: true, lowercase: true },
  reason: { type: String, default: '' }, // why they called (latest call)
  notes: { type: String, default: '' },
  status: { type: String, enum: LEAD_STATUSES, default: 'new' },
  source: { type: String, enum: ['call', 'manual'], default: 'manual' },
  lastCallAt: Date,
  interested: { type: Boolean, default: false }, // the caller showed interest during a call
  interest: { type: String, default: '' }, // what they are interested in
  interactionId: { type: String, default: '', index: true }, // call the voice agent created or updated it on
  notifications: { type: [{ _id: false, channel: String, to: String, status: String, provider: String, at: Date, error: String }], default: [] },
}, { timestamps: true, collection: process.env.LEADS_COLLECTION || 'leads_generated' });

export const Lead = mongoose.models.Lead || mongoose.model('Lead', leadSchema);
