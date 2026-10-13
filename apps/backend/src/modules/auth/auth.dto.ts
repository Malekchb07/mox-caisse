import { IsEmail, IsIn, IsNotEmpty, IsOptional, IsString } from 'class-validator';

export class LoginDto {
  @IsEmail()
  email = '';

  @IsString()
  @IsNotEmpty()
  password = '';

  @IsOptional()
  @IsIn(['mobile', 'web'])
  channel?: 'mobile' | 'web';
}
