import { IsEmail, IsIn, IsNotEmpty, IsOptional, IsString, Matches } from 'class-validator';

export class LoginDto {
  @IsOptional()
  @IsString()
  @Matches(/^[a-z0-9-]+$/i)
  companyCode?: string;

  @IsEmail()
  email = '';

  @IsString()
  @IsNotEmpty()
  password = '';

  @IsOptional()
  @IsIn(['mobile', 'web'])
  channel?: 'mobile' | 'web';
}
