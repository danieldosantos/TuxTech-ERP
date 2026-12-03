const attendanceCustomerData = app.data;
app.data = function () {
  return {...attendanceCustomerData.call(this),
    waCustomerVisible: false, waCustomerFicha: null, waCustomerError: '',
    waCustomerBusy: false, waCustomerGeneration: 0, waCustomerSearch: '', waCustomerResults: null,
  };
};

app.computed.waCustomerScope = function () {
  if (this.component !== 'whatsapp' || !this.sessionUser || !this.page.activeCompanyId || !this.waSelected) return '';
  return [this.sessionUser.id, this.page.activeCompanyId, this.waSelected].join(':');
};

app.methods.waCustomerReset = function () {
  this.waCustomerGeneration++;
  this.waCustomerVisible = false;
  this.waCustomerFicha = null;
  this.waCustomerError = '';
  this.waCustomerBusy = false;
  this.waCustomerSearch = '';
  this.waCustomerResults = null;
};

app.methods.waCustomerRequest = async function (action, data) {
  const scope = this.waCustomerScope;
  if (!scope || this.waCustomerBusy) return;
  const path = '/atendimento/conversas/' + Number(this.waSelected) + '/cliente';
  const generation = this.waCustomerGeneration;
  const isCurrent = () => this.waCustomerScope === scope && this.waCustomerGeneration === generation;
  this.waCustomerBusy = true;
  this.waCustomerError = '';
  try {
    if (action === 'search') {
      this.waCustomerResults = null;
      const result = await this.response(path + '/buscar?q=' + encodeURIComponent(this.waCustomerSearch));
      if (isCurrent()) this.waCustomerResults = result.customers;
      return;
    }
    if (action === 'save') {
      await this.response(path, 'POST', {...data, revision: this.waCustomerFicha.revision});
      if (!isCurrent()) return;
      this.waCustomerSearch = '';
      this.waCustomerResults = null;
    }
    const result = await this.response(path);
    if (isCurrent()) this.waCustomerFicha = result;
  } catch (error) {
    if (isCurrent() && !error.staleResponse) {
      if (error.status === 404 || error.status === 403) this.waCustomerFicha = null;
      this.waCustomerError = error.message;
    }
  } finally {
    if (isCurrent()) this.waCustomerBusy = false;
  }
};

app.methods.waCustomerToggle = function () {
  this.waCustomerVisible = !this.waCustomerVisible;
  if (this.waCustomerVisible) {
    this.waCustomerRequest('load');
    this.$nextTick(() => this.$refs.waCustomerPanel?.focus());
  } else {
    this.$nextTick(() => this.$refs.waCustomerButton?.focus());
  }
};

const attendanceCustomerForms = app.methods.prepareForms;
app.methods.prepareForms = function () {
  attendanceCustomerForms.call(this);
  if (this.component !== 'quotes/form' || this.page.quote) return;
  const customerId = new URLSearchParams(this.route.split('?')[1]).get('customer_id');
  const form = this.forms.find(item => item.key === 'quote');
  if (form && this.page.customers.some(customer => String(customer.id) === customerId)) {
    form.model.customer_id = customerId;
  }
};
