import mongoose from 'mongoose';

export const CLIENT_SOURCES = [
  'Referral',
  'Website',
  'Social Media',
  'LinkedIn',
  'Direct Contact',
  'Other',
];

export const CLIENT_STATUSES = ['Active', 'Inactive'];

const clientSchema = new mongoose.Schema(
  {
    seedKey: {
      type: String,
      trim: true,
      default: null,
    },
    clientName: {
      type: String,
      required: [true, 'Client / Company name is required'],
      trim: true,
      maxlength: 140,
      index: true,
    },
    contactPerson: {
      type: String,
      trim: true,
      maxlength: 120,
      default: '',
    },
    phone: {
      type: String,
      trim: true,
      maxlength: 30,
      default: '',
      index: true,
    },
    whatsapp: {
      type: String,
      trim: true,
      maxlength: 30,
      default: '',
    },
    email: {
      type: String,
      trim: true,
      lowercase: true,
      maxlength: 140,
      default: '',
      index: true,
    },
    businessAddress: {
      type: String,
      trim: true,
      maxlength: 400,
      default: '',
    },
    businessType: {
      type: String,
      trim: true,
      maxlength: 100,
      default: '',
    },
    clientSource: {
      type: String,
      enum: CLIENT_SOURCES,
      default: 'Direct Contact',
    },
    notes: {
      type: String,
      trim: true,
      maxlength: 3000,
      default: '',
    },
    status: {
      type: String,
      enum: CLIENT_STATUSES,
      default: 'Active',
      index: true,
    },
    convertedFromLead: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Lead',
      default: null,
    },
    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
    updatedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'User',
      required: true,
    },
  },
  { timestamps: true }
);

clientSchema.index(
  { seedKey: 1 },
  {
    unique: true,
    partialFilterExpression: { seedKey: { $type: 'string' } },
  }
);
clientSchema.index(
  { convertedFromLead: 1 },
  {
    unique: true,
    partialFilterExpression: { convertedFromLead: { $type: 'objectId' } },
  }
);
clientSchema.index({ status: 1, createdAt: -1 });
clientSchema.index({ clientName: 'text', contactPerson: 'text', email: 'text', phone: 'text' });

export default mongoose.model('Client', clientSchema);
