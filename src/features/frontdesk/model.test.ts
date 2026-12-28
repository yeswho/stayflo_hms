import { describe, expect, it } from 'vitest';
import { CheckInFieldsInput } from './model';

describe('CheckInFieldsInput', () => {
  it('accepts its own output, so a registration with blank answers survives the action parsing it again', () => {
    const inBrowser = CheckInFieldsInput.parse({
      roomId: '00000000-0000-4000-8000-0000000000d1',
      purposeOfVisit: '',
      arrivedFrom: '',
      nextDestination: '',
      cardSigned: true,
      idScanKeys: [],
      passportNo: '',
      visaNo: '',
      roomNotReady: null,
    });

    expect(inBrowser).toMatchObject({ purposeOfVisit: null, passportNo: null, visaNo: null });
    expect(CheckInFieldsInput.safeParse(inBrowser).error?.issues).toBeUndefined();
  });
});
