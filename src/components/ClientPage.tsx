import { useEffect, useMemo, useState } from 'react';
import { GENERATOR_OPTIONS, HERO_IMAGE_URL } from '../data/seedData';
import { BookingQueryInput, GeneratorOption, GeneratorSizeGroup } from '../types';
import { fetchPublicCatalog, submitCustomerQuery } from '../services/googleSheets';
import { formatRupees } from '../utils/bookingQuery';
import { ClientHeader } from './ClientHeader';
import { GeneratorImage } from './GeneratorImage';
import { QueryFormCard } from './QueryFormCard';
import { CustomerInfoSections } from './CustomerInfoSections';

interface ClientPageProps {
  onOpenOwnerPortal: () => void;
}

const SIZE_FILTERS: Array<{ id: 'All' | GeneratorSizeGroup; label: string }> = [
  { id: 'All', label: 'All Capacities' },
  { id: 'Small', label: 'Small (20–45 kVA)' },
  { id: 'Medium', label: 'Medium (100 kVA)' },
  { id: 'Heavy', label: 'Heavy (250–500 kVA)' },
];

export function ClientPage({ onOpenOwnerPortal }: ClientPageProps) {
  const [catalog, setCatalog] = useState<GeneratorOption[]>(GENERATOR_OPTIONS);
  const [selectedGeneratorId, setSelectedGeneratorId] = useState<string>(GENERATOR_OPTIONS[1]?.id ?? '');
  const [sizeFilter, setSizeFilter] = useState<'All' | GeneratorSizeGroup>('All');

  useEffect(() => {
    let active = true;
    fetchPublicCatalog()
      .then((liveCatalog) => {
        if (!active) return;
        setCatalog(liveCatalog);
        setSelectedGeneratorId((prev) =>
          liveCatalog.some((u) => u.id === prev) ? prev : liveCatalog[0]?.id ?? ''
        );
      })
      .catch(() => {
        // Keep default fallback options if API temporarily unavailable
      });
    return () => {
      active = false;
    };
  }, []);

  const visibleGenerators = useMemo(() => {
    if (sizeFilter === 'All') return catalog;
    return catalog.filter((unit) => unit.sizeGroup === sizeFilter);
  }, [catalog, sizeFilter]);

  const { lowestRate, capacityLabel } = useMemo(() => {
    if (catalog.length === 0) {
      return { lowestRate: 0, capacityLabel: 'Custom kVA' };
    }
    const rates = catalog.map((u) => u.dailyRate);
    const kvas = catalog.map((u) => u.kva);
    const minKva = Math.min(...kvas);
    const maxKva = Math.max(...kvas);
    return {
      lowestRate: Math.min(...rates),
      capacityLabel: minKva === maxKva ? `${minKva} kVA` : `${minKva}–${maxKva} kVA`,
    };
  }, [catalog]);

  const scrollToSection = (sectionId?: string) => {
    if (!sectionId) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    document.getElementById(sectionId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleSelectFleetUnit = (unitId: string) => {
    setSelectedGeneratorId(unitId);
    scrollToSection('booking-form');
  };

  const handleSubmit = async (input: BookingQueryInput) => {
    return submitCustomerQuery(input);
  };

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-[#0F172A] flex flex-col">
      <ClientHeader onScrollTo={scrollToSection} />

      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-8 sm:px-6 lg:px-8">
        <div className="space-y-12">
          {/* 2-Column Balanced Split: Value Prop + Direct Customer Booking Form */}
          <section className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-stretch">
            <div className="flex flex-col justify-between overflow-hidden rounded-xl border border-slate-200 bg-white lg:col-span-5">
              <div className="p-6 sm:p-8">
                <p className="text-xs font-medium text-slate-500">
                  {capacityLabel} · Same-Day Dispatch · 24/7 Support
                </p>
                <h1
                  className="mt-3 font-display font-bold tracking-tight text-slate-950"
                  style={{
                    fontSize: 'clamp(2rem, 3.1vw, 2.75rem)',
                    lineHeight: 1.1,
                    textWrap: 'balance',
                  }}
                >
                  Reliable power generators for your site or event.
                </h1>
                <p className="mt-3 text-sm leading-relaxed text-slate-600">
                  Tell us your location, power requirement, and dates. Our team calls back within 30 minutes with
                  availability, delivery timing, and a clear quote—no sign-up needed.
                </p>

                <dl className="mt-6 grid grid-cols-3 gap-4 border-t border-slate-200 pt-5 text-xs">
                  <div>
                    <dt className="text-slate-500">Capacity</dt>
                    <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-950">
                      {capacityLabel}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Callback</dt>
                    <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-950">
                      Under 30m
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate-500">Rates From</dt>
                    <dd className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-950">
                      {lowestRate > 0 ? `${formatRupees(lowestRate)} / day` : 'On request'}
                    </dd>
                  </div>
                </dl>
              </div>

              <div className="h-52 w-full border-t border-slate-200 bg-slate-100 sm:h-60 lg:h-64">
                <GeneratorImage
                  src={HERO_IMAGE_URL}
                  alt="Balaji Generator Rental 350 kVA industrial standby generator ready for commercial dispatch"
                  title="Balaji Generator Rental Fleet"
                  subtitle="350 kVA Enclosed Standby Unit"
                  className="h-full w-full object-cover"
                />
              </div>
            </div>

            <div className="lg:col-span-7">
              <QueryFormCard
                generators={catalog}
                selectedGeneratorId={selectedGeneratorId}
                onSelectGenerator={setSelectedGeneratorId}
                onSubmitQuery={handleSubmit}
              />
            </div>
          </section>

          {/* Filterable Generator Options */}
          <section id="fleet-options" aria-label="Available generators">
            <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h2 className="text-xl font-bold tracking-tight text-slate-950">Available Generators</h2>
                <p className="mt-1 text-sm text-slate-600">
                  Compare capacities, noise levels, and ideal use cases—click any unit to pre-fill the form above.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-200/70 p-1 w-fit">
                {SIZE_FILTERS.map((filter) => {
                  const active = sizeFilter === filter.id;
                  return (
                    <button
                      key={filter.id}
                      type="button"
                      onClick={() => setSizeFilter(filter.id)}
                      className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        active ? 'bg-white text-slate-950 shadow-xs' : 'text-slate-600 hover:text-slate-950'
                      }`}
                    >
                      {filter.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {visibleGenerators.length === 0 ? (
              <div className="mt-6 rounded-xl border border-dashed border-slate-300 bg-white p-10 text-center">
                <p className="text-sm font-semibold text-slate-900">No generators in this capacity range right now.</p>
                <p className="mt-1 text-xs text-slate-500">
                  Switch to All Capacities or submit a booking query above and our team will recommend a match.
                </p>
                {sizeFilter !== 'All' && (
                  <button
                    type="button"
                    onClick={() => setSizeFilter('All')}
                    className="mt-4 rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800"
                  >
                    Show All Capacities
                  </button>
                )}
              </div>
            ) : (
            <div className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
              {visibleGenerators.map((unit) => {
                const isSelected = unit.id === selectedGeneratorId;
                return (
                  <article
                    key={unit.id}
                    className={`flex flex-col overflow-hidden rounded-xl border bg-white transition-transform duration-150 hover:-translate-y-0.5 ${
                      isSelected ? 'border-amber-600' : 'border-slate-200'
                    }`}
                  >
                    <div className="aspect-[4/3] w-full overflow-hidden border-b border-slate-200 bg-slate-100">
                      <GeneratorImage
                        src={unit.imageUrl}
                        alt={`${unit.name} — ${unit.kva} kVA ${unit.fuelType} generator`}
                        title={unit.name}
                        subtitle={`${unit.kva} kVA · ${unit.fuelType}`}
                        className="h-full w-full object-cover"
                      />
                    </div>

                    <div className="flex flex-1 flex-col p-5">
                      <p className="font-mono text-xs text-slate-500">
                        {unit.kva} kVA · {unit.fuelType} · {unit.noiseLevelDb} dBA
                      </p>
                      <h3 className="mt-1.5 text-base font-bold text-slate-950">{unit.name}</h3>
                      <p className="mt-1 text-xs font-medium text-amber-800">
                        Best for: {unit.bestFor}
                      </p>
                      <p className="mt-2 text-sm leading-relaxed text-slate-600">{unit.summary}</p>

                      <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 text-xs">
                        <div>
                          <dt className="text-slate-500">Power Output</dt>
                          <dd className="mt-0.5 font-medium text-slate-900">{unit.phase}</dd>
                        </div>
                        <div>
                          <dt className="text-slate-500">Fuel Tank</dt>
                          <dd className="mt-0.5 font-mono tabular-nums font-medium text-slate-900">
                            {unit.fuelTankLiters} L
                          </dd>
                        </div>
                      </dl>

                      <div className="mt-auto pt-5">
                        <div className="flex items-center justify-between gap-3 border-t border-slate-200 pt-4">
                          <p className="font-mono text-base font-bold tabular-nums text-slate-950">
                            {formatRupees(unit.dailyRate)}
                            <span className="text-xs font-normal text-slate-500"> / day</span>
                          </p>
                          <button
                            type="button"
                            onClick={() => handleSelectFleetUnit(unit.id)}
                            className={`rounded-lg px-3.5 py-2 text-xs font-semibold transition-colors whitespace-nowrap ${
                              isSelected
                                ? 'bg-amber-600 text-white hover:bg-amber-700'
                                : 'bg-slate-900 text-white hover:bg-slate-800'
                            }`}
                          >
                            {isSelected ? 'Selected in Form' : 'Select & Get Quote'}
                          </button>
                        </div>
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
            )}
          </section>

          <CustomerInfoSections onRaiseQuery={() => scrollToSection('booking-form')} />
        </div>
      </main>

      <footer className="mt-16 border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-3 px-4 py-6 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-8">
          <p className="font-medium text-slate-700">
            Balaji Generator Rental · Commercial &amp; Event Power Solutions
          </p>
          <div className="flex flex-wrap items-center gap-5">
            <button type="button" onClick={() => scrollToSection('booking-form')} className="hover:text-slate-900">
              Book Generator
            </button>
            <button type="button" onClick={() => scrollToSection('fleet-options')} className="hover:text-slate-900">
              Generators
            </button>
            <button type="button" onClick={() => scrollToSection('how-it-works')} className="hover:text-slate-900">
              How It Works
            </button>
            <button type="button" onClick={() => scrollToSection('faq')} className="hover:text-slate-900">
              FAQ
            </button>
            <span className="text-slate-300" aria-hidden="true">|</span>
            <button
              type="button"
              onClick={onOpenOwnerPortal}
              className="text-slate-400 hover:text-slate-700"
            >
              Owner Portal
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
