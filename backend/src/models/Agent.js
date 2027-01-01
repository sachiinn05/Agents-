import mongoose from 'mongoose';

const agentSchema = new mongoose.Schema({
  owner: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  orgName: { type: String, required: true, trim: true },          // e.g. "City Public School"
  type: { type: String, enum: ['school', 'hospital', 'custom'], default: 'school' },
  agentName: { type: String, required: true, trim: true },
  greeting: { type: String, required: true },
  instructions: { type: String, required: true },
  knowledge: { type: String, default: '' },                        // facts the agent may quote
  language: { type: String, default: 'en-IN' },
  transferNumber: { type: String, default: '' },                   // E.164, optional
  hoursEnabled: { type: Boolean, default: false },                 // answer only between openTime and closeTime
  openTime: { type: String, default: '08:00' },                    // HH:MM, 24 hour, India time
  closeTime: { type: String, default: '17:00' },
  closedMessage: { type: String, default: '' },                    // spoken outside hours; empty = default text
}, { timestamps: true });

export const Agent = mongoose.models.Agent || mongoose.model('Agent', agentSchema);
