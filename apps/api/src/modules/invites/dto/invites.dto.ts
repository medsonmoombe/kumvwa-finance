import { IsBoolean, IsEmail, IsString, MaxLength, MinLength } from 'class-validator';

import { StrongPassword } from '../../../common/decorators/strong-password.decorator';

export class CreateInviteDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  clientName!: string;

  @IsString()
  phone!: string;

  /** The invite is delivered by email — required (no SMS channel yet). */
  @IsEmail()
  email!: string;
}

/** A signed-in borrower accepting an invite from another lender. */
export class AcceptInviteDto {
  @IsString()
  @MinLength(3)
  @MaxLength(40)
  code!: string;
}

/**
 * Option-A onboarding: the invite code only mints the ACCOUNT (name +
 * password). KYC (NRC / DOB / address) is completed post-login in the
 * app's profile wizard — see PATCH /clients/me/profile.
 */
export class CompleteInviteDto {
  @IsString()
  @MinLength(3)
  @MaxLength(120)
  fullName!: string;

  @IsString()
  @StrongPassword()
  password!: string;

  @IsBoolean()
  consent!: boolean;
}
