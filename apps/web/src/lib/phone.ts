/** Numéro international ; huit chiffres : un numéro tunisien. */
export const international = (phone: string) => {
  const digits = phone.replace(/\D/g, '').replace(/^00/, '');
  return digits.length === 8 ? `216${digits}` : digits;
};
