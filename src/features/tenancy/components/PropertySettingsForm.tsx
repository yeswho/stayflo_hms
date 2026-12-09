'use client';

import type { PropertyFormValues } from './propertyFormValues';
import type { ActionCall, ActionResult } from '@/server/action';
import { useRouter } from '@/libs/I18nNavigation';
import { PropertyForm } from './PropertyForm';

type UpdateSettings = (call: ActionCall<'property'>) => Promise<ActionResult<unknown>>;

export function PropertySettingsForm(props: {
  propertySlug: string;
  propertyId: string;
  initial: PropertyFormValues;
  readOnly: boolean;
  updatePropertySettings: UpdateSettings;
}) {
  const router = useRouter();

  return (
    <PropertyForm
      mode="edit"
      initial={props.initial}
      readOnly={props.readOnly}
      onSubmit={values => props.updatePropertySettings({ input: values, propertySlug: props.propertySlug, propertyId: props.propertyId })}
      onSaved={() => router.refresh()}
    />
  );
}
