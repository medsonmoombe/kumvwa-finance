import { applyDecorators } from '@nestjs/common';
import { Matches, MinLength } from 'class-validator';

/**
 * The rule for any NEW password (registration, reset, change, invite, staff).
 *
 * Ten characters plus a letter and a number is the smallest rule that stops
 * the obvious guesses without pushing lenders towards sticky notes. Existing
 * sign-in DTOs deliberately stay at 8: they validate a password the user
 * already has, and tightening them would lock people out of their own account.
 */
export function StrongPassword() {
  return applyDecorators(
    MinLength(10, { message: 'Password must be at least 10 characters' }),
    Matches(/[A-Za-z]/, { message: 'Password must include a letter' }),
    Matches(/\d/, { message: 'Password must include a number' }),
  );
}
