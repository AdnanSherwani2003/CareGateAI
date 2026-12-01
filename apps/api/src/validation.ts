import { BadRequestException, Injectable, PipeTransform } from "@nestjs/common";
import { contractValidator } from "@caregate/contracts";

@Injectable()
export class ContractPipe implements PipeTransform {
  private readonly validate: ReturnType<typeof contractValidator>;
  constructor(name: string) {
    this.validate = contractValidator(name);
  }
  transform(value: unknown) {
    if (!this.validate(value)) throw new BadRequestException("INVALID_CONTRACT");
    return value;
  }
}

export function uuid(value: string): string {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value))
    throw new BadRequestException("INVALID_IDENTIFIER");
  return value;
}
