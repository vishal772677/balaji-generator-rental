import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { CUSTOMER_FAQS, INCLUDED_FEATURES, RENTAL_STEPS } from '../data/seedData';

interface CustomerInfoSectionsProps {
  onRaiseQuery: () => void;
}

export function CustomerInfoSections({ onRaiseQuery }: CustomerInfoSectionsProps) {
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);

  return (
    <div className="space-y-12">
      {/* How Booking Works + What's Included */}
      <section
        id="how-it-works"
        aria-label="How generator booking works"
        className="grid grid-cols-1 gap-8 lg:grid-cols-12"
      >
        <div className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 lg:col-span-8">
          <p className="text-xs font-medium text-slate-500">Simple 3-Step Rental Process</p>
          <h2 className="mt-1 text-xl font-bold tracking-tight text-slate-950">
            How Booking Works
          </h2>

          <div className="mt-6 grid grid-cols-1 gap-6 sm:grid-cols-3">
            {RENTAL_STEPS.map((item) => (
              <div key={item.step} className="border-t border-slate-200 pt-4">
                <p className="font-mono text-xs font-semibold text-amber-700">{item.step}.</p>
                <h3 className="mt-1.5 text-sm font-bold text-slate-950">{item.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">{item.detail}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6 sm:p-8 lg:col-span-4">
          <div>
            <p className="text-xs font-medium text-slate-500">Standard Rental Support</p>
            <h2 className="mt-1 text-xl font-bold tracking-tight text-slate-950">
              Included With Every Unit
            </h2>
            <ul className="mt-5 space-y-3 border-t border-slate-200 pt-4 text-sm text-slate-700">
              {INCLUDED_FEATURES.map((feature) => (
                <li key={feature} className="flex items-start gap-2.5">
                  <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-600" aria-hidden="true" />
                  <span>{feature}</span>
                </li>
              ))}
            </ul>
          </div>

          <button
            type="button"
            onClick={onRaiseQuery}
            className="mt-6 w-full rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-900 transition-colors hover:bg-slate-50 whitespace-nowrap"
          >
            Request Availability &amp; Quote
          </button>
        </div>
      </section>

      {/* Essential Rental Questions (FAQ) */}
      <section id="faq" aria-label="Common booking questions" className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8">
        <div className="border-b border-slate-200 pb-4">
          <p className="text-xs font-medium text-slate-500">Before You Book</p>
          <h2 className="mt-1 text-xl font-bold tracking-tight text-slate-950">
            Common Questions
          </h2>
        </div>

        <div className="divide-y divide-slate-200">
          {CUSTOMER_FAQS.map((faq, idx) => {
            const isOpen = openFaqIndex === idx;
            return (
              <div key={faq.question} className="py-4">
                <button
                  type="button"
                  aria-expanded={isOpen}
                  onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                  className="flex w-full items-center justify-between gap-4 text-left text-sm font-semibold text-slate-950 hover:text-amber-700"
                >
                  <span>{faq.question}</span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-slate-500 transition-transform duration-150 ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>
                {isOpen && (
                  <p className="mt-2.5 max-w-3xl text-sm leading-relaxed text-slate-600">
                    {faq.answer}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
