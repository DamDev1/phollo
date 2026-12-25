import mongoose, { Schema, Document, Model } from 'mongoose';

export type ExpenseCategory =
  | 'VPS'
  | 'DOMAIN'
  | 'EMAIL'
  | 'MARKETING'
  | 'PAYMENT_FEE'
  | 'LEGAL'
  | 'OTHER';

export type ExpenseFrequency = 'ONE_TIME' | 'MONTHLY' | 'YEARLY';

export interface IPlatformExpense extends Document {
  title: string;
  category: ExpenseCategory;
  amountUsd: number;
  incurredAt: Date;
  frequency: ExpenseFrequency;
  notes?: string;
  createdByEmail?: string;
  createdAt: Date;
  updatedAt: Date;
}

const PlatformExpenseSchema = new Schema<IPlatformExpense>(
  {
    title: {
      type: String,
      required: true,
      trim: true,
      maxlength: 140,
    },
    category: {
      type: String,
      enum: ['VPS', 'DOMAIN', 'EMAIL', 'MARKETING', 'PAYMENT_FEE', 'LEGAL', 'OTHER'],
      default: 'VPS',
      index: true,
    },
    amountUsd: {
      type: Number,
      required: true,
      min: [0.01, 'Expense amount must be greater than 0'],
    },
    incurredAt: {
      type: Date,
      required: true,
      default: Date.now,
      index: true,
    },
    frequency: {
      type: String,
      enum: ['ONE_TIME', 'MONTHLY', 'YEARLY'],
      default: 'ONE_TIME',
    },
    notes: {
      type: String,
      trim: true,
      maxlength: 500,
    },
    createdByEmail: {
      type: String,
      trim: true,
      lowercase: true,
    },
  },
  { timestamps: true }
);

PlatformExpenseSchema.index({ incurredAt: -1 }, { name: 'expense_incurred_desc' });

const PlatformExpense: Model<IPlatformExpense> =
  mongoose.models.PlatformExpense ||
  mongoose.model<IPlatformExpense>('PlatformExpense', PlatformExpenseSchema);

export default PlatformExpense;
