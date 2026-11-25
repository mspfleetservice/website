interface AddressParts {
  readonly street: string;
  readonly locality: string;
  readonly region: string;
  readonly postalCode: string;
}

/** The address on one line, as the page reads it out and as a map searches it. */
export function addressText(address: AddressParts): string {
  return `${address.street}, ${address.locality}, ${address.region} ${address.postalCode}`;
}
