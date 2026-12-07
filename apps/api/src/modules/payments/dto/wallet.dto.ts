import { IsNumber, Min } from 'class-validator';

/**
 * Kwacha, as entered. The server re-checks the wallet's own min/max and daily
 * ceiling — these bounds only catch obvious nonsense early.
 */
export class WalletAmountDto {
  @IsNumber()
  @Min(0.01)
  amount!: number;
}
