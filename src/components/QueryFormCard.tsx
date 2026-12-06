import { FormEvent, useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { BookingQueryInput, BookingQueryRecord, GeneratorOption } from '../types';
import {
  calculateEstimatedTotal,
  calculateQueryDays,
  formatRupees,
  validateBookingQuery,
} from '../utils/bookingQuery';

interface QueryFormCardProps {
  generators: GeneratorOption[];
  selectedGeneratorId: string;
  onSelectGenerator: (id: string) => void;
  onSubmitQuery: (input: BookingQueryInput) => Promise<BookingQueryRecord>;
}

function getDateOffset(daysFromNow: number): string {
  const date = new Date();
  date.setDate(date.getDate() + daysFromNow);
  return date.toISOString().slice(0, 10);
}

export function QueryFormCard({
  generators,
  selectedGeneratorId,
  onSelectGenerator,
  onSubmitQuery,
}: QueryFormCardProps) {
  const [form, setForm] = useState<BookingQueryInput>({
    customerName: '',
    phone: '',
    email: '',
    siteAddress: '',
    generatorId: selectedGeneratorId || generators[0]?.id || '',
    quantity: 1,
    startDate: getDateOffset(1),
    endDate: getDateOffset(3),
    message: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submittedRecord, setSubmittedRecord] = useState<BookingQueryRecord | null>(null);

  useEffect(() => {
    if (selectedGeneratorId) {
      setForm((prev) => ({ ...prev, generatorId: selectedGeneratorId }));
    }
  }, [selectedGeneratorId]);

  const updateField = <K extends keyof BookingQueryInput>(field: K, value: BookingQueryInput[K]) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (field === 'generatorId' && typeof value === 'string') {
      onSelectGenerator(value);
    }
    if (submitError) setSubmitError(null);
    setErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  const selectedUnit = generators.find((g) => g.id === form.generatorId) ?? generators[0];
  const days = calculateQueryDays(form.startDate, form.endDate);
  const estimatedTotal = selectedUnit
    ? calculateEstimatedTotal(selectedUnit.dailyRate, form.quantity, days)
    : 0;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSubmitError(null);
    const validationErrors = validateBookingQuery(form);
    setErrors(validationErrors);
    if (Object.keys(validationErrors).length > 0) {
      return;
    }

    setIsSubmitting(true);
    try {
      const created = await onSubmitQuery(form);
      setSubmittedRecord(created);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Unable to submit your query right now. Please try again.'
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleReset = () => {
    setSubmittedRecord(null);
    setErrors({});
    setSubmitError(null);
    setForm({
      customerName: '',
      phone: '',
      email: '',
      siteAddress: '',
      generatorId: selectedGeneratorId || generators[0]?.id || '',
      quantity: 1,
      startDate: getDateOffset(1),
      endDate: getDateOffset(3),
      message: '',
    });
  };

  if (submittedRecord) {
    return (
      <section
        id="booking-form"
        className="flex h-full flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 sm:p-8"
      >
        <div>
          <div className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-50 text-emerald-700">
            <Check className="h-5 w-5" aria-hidden="true" />
          </div>
          <p className="mt-4 text-xs font-medium text-slate-500">
            Reference {submittedRecord.queryId} · Confirmation logged
          </p>
          <h2 className="mt-1 text-2xl font-bold tracking-tight text-slate-950">
            Booking Query Received
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-600">
            Thank you, {submittedRecord.customerName}. Our dispatch team has received your inquiry and will reach out
            on <span className="font-medium text-slate-900">{submittedRecord.phone}</span> within 30 minutes with
            confirmed availability and final pricing.
          </p>

          <dl className="mt-6 grid grid-cols-1 gap-4 border-t border-slate-200 pt-5 text-sm sm:grid-cols-2">
            <div>
              <dt className="text-xs text-slate-500">Generator Requested</dt>
              <dd className="mt-0.5 font-semibold text-slate-950">
                {submittedRecord.generatorName} × {submittedRecord.quantity}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Rental Window</dt>
              <dd className="mt-0.5 font-mono tabular-nums text-slate-900">
                {submittedRecord.startDate} → {submittedRecord.endDate} ({submittedRecord.days}d)
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Estimated Rental</dt>
              <dd className="mt-0.5 font-mono text-base font-bold tabular-nums text-slate-950">
                {formatRupees(submittedRecord.estimatedTotal)}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-slate-500">Contact Email</dt>
              <dd className="mt-0.5 text-slate-800 truncate">{submittedRecord.email}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="text-xs text-slate-500">Delivery / Site Address</dt>
              <dd className="mt-0.5 text-slate-800">{submittedRecord.siteAddress}</dd>
            </div>
          </dl>
        </div>

        <div className="mt-7 border-t border-slate-200 pt-5">
          <button
            type="button"
            onClick={handleReset}
            className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 whitespace-nowrap"
          >
            Submit Another Query
          </button>
        </div>
      </section>
    );
  }

  return (
    <section
      id="booking-form"
      className="flex h-full flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 sm:p-8"
    >
      <div>
        <div className="border-b border-slate-200 pb-4">
          <p className="text-xs font-medium text-slate-500">
            Free Quote Request · No account or advance payment required
          </p>
          <h2 className="mt-1 text-xl font-bold tracking-tight text-slate-950">
            Raise a Generator Booking Query
          </h2>
        </div>

        <form onSubmit={handleSubmit} noValidate className="mt-5 space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="query-name" className="block text-sm font-medium text-slate-800">
                Full Name *
              </label>
              <input
                id="query-name"
                type="text"
                placeholder="e.g. Rohan Mehta"
                value={form.customerName}
                onChange={(e) => updateField('customerName', e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-600 focus:outline-none"
              />
              {errors.customerName && (
                <p className="mt-1 text-xs font-medium text-red-700" role="alert">
                  {errors.customerName}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="query-phone" className="block text-sm font-medium text-slate-800">
                Phone Number *
              </label>
              <input
                id="query-phone"
                type="tel"
                placeholder="+91 98200 11223"
                value={form.phone}
                onChange={(e) => updateField('phone', e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-600 focus:outline-none"
              />
              {errors.phone && (
                <p className="mt-1 text-xs font-medium text-red-700" role="alert">
                  {errors.phone}
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="query-email" className="block text-sm font-medium text-slate-800">
                Email Address *
              </label>
              <input
                id="query-email"
                type="email"
                placeholder="name@company.com"
                value={form.email}
                onChange={(e) => updateField('email', e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-600 focus:outline-none"
              />
              {errors.email && (
                <p className="mt-1 text-xs font-medium text-red-700" role="alert">
                  {errors.email}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="query-generator" className="block text-sm font-medium text-slate-800">
                Generator Capacity *
              </label>
              <select
                id="query-generator"
                value={form.generatorId}
                onChange={(e) => updateField('generatorId', e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-amber-600 focus:outline-none"
              >
                {generators.map((unit) => (
                  <option key={unit.id} value={unit.id}>
                    {unit.name} · {unit.fuelType} ({formatRupees(unit.dailyRate)}/day)
                  </option>
                ))}
              </select>
              {errors.generatorId && (
                <p className="mt-1 text-xs font-medium text-red-700" role="alert">
                  {errors.generatorId}
                </p>
              )}
            </div>
          </div>

          {selectedUnit && (
            <p className="text-xs text-slate-600">
              <span className="font-semibold text-slate-900">Best for:</span> {selectedUnit.bestFor} ·{' '}
              {selectedUnit.phase} · {selectedUnit.noiseLevelDb} dBA
            </p>
          )}

          <div>
            <label htmlFor="query-address" className="block text-sm font-medium text-slate-800">
              Delivery / Site Address *
            </label>
            <input
              id="query-address"
              type="text"
              placeholder="Street address, landmark, city"
              value={form.siteAddress}
              onChange={(e) => updateField('siteAddress', e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-600 focus:outline-none"
            />
            {errors.siteAddress && (
              <p className="mt-1 text-xs font-medium text-red-700" role="alert">
                {errors.siteAddress}
              </p>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label htmlFor="query-start-date" className="block text-sm font-medium text-slate-800">
                Start Date *
              </label>
              <input
                id="query-start-date"
                type="date"
                value={form.startDate}
                onChange={(e) => updateField('startDate', e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 focus:border-amber-600 focus:outline-none"
              />
              {errors.startDate && (
                <p className="mt-1 text-xs font-medium text-red-700" role="alert">
                  {errors.startDate}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="query-end-date" className="block text-sm font-medium text-slate-800">
                End Date *
              </label>
              <input
                id="query-end-date"
                type="date"
                value={form.endDate}
                onChange={(e) => updateField('endDate', e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 focus:border-amber-600 focus:outline-none"
              />
              {errors.endDate && (
                <p className="mt-1 text-xs font-medium text-red-700" role="alert">
                  {errors.endDate}
                </p>
              )}
            </div>

            <div>
              <label htmlFor="query-quantity" className="block text-sm font-medium text-slate-800">
                Units *
              </label>
              <input
                id="query-quantity"
                type="number"
                min={1}
                max={50}
                value={form.quantity}
                onChange={(e) => updateField('quantity', Math.max(1, Number(e.target.value) || 1))}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums text-slate-900 focus:border-amber-600 focus:outline-none"
              />
              {errors.quantity && (
                <p className="mt-1 text-xs font-medium text-red-700" role="alert">
                  {errors.quantity}
                </p>
              )}
            </div>
          </div>

          <div>
            <label htmlFor="query-message" className="block text-sm font-medium text-slate-800">
              Additional Details (Optional)
            </label>
            <textarea
              id="query-message"
              rows={2}
              placeholder="Equipment you need to power, shift hours, cabling, or delivery time..."
              value={form.message}
              onChange={(e) => updateField('message', e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-amber-600 focus:outline-none"
            />
          </div>

          {submitError && (
            <p
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
            >
              {submitError}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-4 border-t border-slate-200 pt-4">
            <div>
              <p className="text-xs text-slate-500">
                Est. Rental ({days > 0 ? `${days}d × ${form.quantity} unit${form.quantity === 1 ? '' : 's'}` : 'Select dates'})
              </p>
              <p className="font-mono text-lg font-bold tabular-nums text-slate-950">
                {estimatedTotal > 0 ? formatRupees(estimatedTotal) : '—'}
                <span className="ml-2 font-sans text-xs font-normal text-slate-500">
                  Final quote confirmed on call
                </span>
              </p>
            </div>
            <button
              type="submit"
              disabled={isSubmitting}
              className="rounded-lg bg-amber-600 px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-amber-700 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              {isSubmitting ? 'Submitting Query...' : 'Submit Booking Query'}
            </button>
          </div>
        </form>
      </div>
    </section>
  );
}
