'use client';

import type { PropertyFormValues } from './propertyFormValues';
import type { ActionCall, ActionResult } from '@/server/action';
import { useState } from 'react';
import { useRouter } from '@/libs/I18nNavigation';
import { PropertyForm } from './PropertyForm';
import { NEW_PROPERTY_DEFAULTS } from './propertyFormValues';

type CreateProperty = (call: ActionCall<'org'>) => Promise<ActionResult<{ id: string; slug: string; businessDate: string }>>;

/** Creates a property, then opens it. One idempotency key per form, so a retried submit can't create two. */
export function CreatePropertyForm(props: { createProperty: CreateProperty }) {
  const router = useRouter();
  const [idempotencyKey] = useState(() => crypto.randomUUID());

  return (
    <PropertyForm
      mode="create"
      initial={NEW_PROPERTY_DEFAULTS}
      onSubmit={(values: PropertyFormValues) => props.createProperty({ input: values, idempotencyKey })}
      onSaved={values => router.push(`/dashboard/${values.slug}`)}
    />
  );
}
