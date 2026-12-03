const contextualHelpData=app.data;
app.data=function(){return {...contextualHelpData.call(this),helpGuide:null,helpScope:'',helpLoading:false,helpError:''};};
app.methods.helpLoad=async function(route=this.route){if(this.helpLoading)return;this.helpLoading=true;this.helpError='';this.helpGuide=null;const scope=this.route;try{const result=await this.response('/assistente/guia?rota='+encodeURIComponent(route.split('?')[0]));if(this.route===scope){this.helpGuide=result.guide;this.helpScope=scope;}}catch(e){if(this.route===scope)this.helpError=e.message;}finally{this.helpLoading=false;}};
