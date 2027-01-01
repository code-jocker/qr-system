export function transform(_doc, ret) {
  ret.id = ret._id?.toString?.() ?? ret._id;
  delete ret._id;
  delete ret.__v;
  delete ret.passwordHash;
  delete ret.tokenHash;
  return ret;
}

export const baseOptions = {
  timestamps: true,
  toJSON: { transform },
  toObject: { transform },
};

export const oid = (schema, ref, required = true) => ({
  type: schema.Types.ObjectId,
  ref,
  required,
});
