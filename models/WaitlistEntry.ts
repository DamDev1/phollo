import mongoose, { Schema, Document, Model } from 'mongoose';

export type WaitlistRole = 'COPIER' | 'TRADER';
export type WaitlistStatus = 'WAITING' | 'INVITED' | 'JOINED';

export interface IWaitlistEntry extends Document {
  name: string;
  email: string;
  role: WaitlistRole;
  contactHandle?: string;
  status: WaitlistStatus;
  referralCode: string;
  referredBy?: string;
  referralsCount: number;
  position: number;
  invitedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const WaitlistEntrySchema = new Schema<IWaitlistEntry>(
  {
    name: {
      type: String,
      required: true,
      trim: true,
      maxlength: 80,
    },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      index: true,
    },
    role: {
      type: String,
      enum: ['COPIER', 'TRADER'],
      default: 'COPIER',
      index: true,
    },
    contactHandle: {
      type: String,
      trim: true,
      maxlength: 80,
    },
    status: {
      type: String,
      enum: ['WAITING', 'INVITED', 'JOINED'],
      default: 'WAITING',
      index: true,
    },
    referralCode: {
      type: String,
      required: true,
      unique: true,
      uppercase: true,
      trim: true,
      index: true,
    },
    referredBy: {
      type: String,
      uppercase: true,
      trim: true,
    },
    referralsCount: {
      type: Number,
      default: 0,
      min: 0,
    },
    position: {
      type: Number,
      required: true,
      min: 1,
      index: true,
    },
    invitedAt: {
      type: Date,
    },
  },
  { timestamps: true }
);

WaitlistEntrySchema.index({ status: 1, role: 1, createdAt: 1 });

const WaitlistEntry: Model<IWaitlistEntry> =
  mongoose.models.WaitlistEntry ||
  mongoose.model<IWaitlistEntry>('WaitlistEntry', WaitlistEntrySchema);

export default WaitlistEntry;
