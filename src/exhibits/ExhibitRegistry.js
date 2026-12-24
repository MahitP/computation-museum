/** id → exhibit, with wing grouping used by the ledger and wayfinding. */
export class ExhibitRegistry {
  constructor() {
    this._byId = new Map();
  }

  register(exhibit) {
    if (this._byId.has(exhibit.id)) {
      throw new Error(`ExhibitRegistry: duplicate exhibit id "${exhibit.id}"`);
    }
    this._byId.set(exhibit.id, exhibit);
    return exhibit;
  }

  get(id) { return this._byId.get(id) ?? null; }

  get all() { return [...this._byId.values()]; }

  byWing(wing) { return this.all.filter((e) => e.wing === wing); }

  idsByWing(wing) { return this.byWing(wing).map((e) => e.id); }
}
