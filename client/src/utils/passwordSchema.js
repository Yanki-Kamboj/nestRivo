import { z } from 'zod';

export const passwordSchema = z.string()
  .min(8, 'Use at least 8 characters')
  .max(72, 'Use no more than 72 characters')
  .regex(/\p{Ll}/u, 'Include a lowercase letter')
  .regex(/\p{Lu}/u, 'Include an uppercase letter')
  .regex(/\d/, 'Include a number')
  .regex(/[\p{P}\p{S}]/u, 'Include a special character')
  .refine(password => new TextEncoder().encode(password).length <= 72, 'Use no more than 72 bytes');
