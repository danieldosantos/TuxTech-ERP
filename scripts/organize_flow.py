#!/usr/bin/env python3
"""Organiza coordenadas/grupos do flow sem alterar código, ligações ou configuração."""
import json
from pathlib import Path
ROOT=Path(__file__).resolve().parent.parent

def organize():
 p=ROOT/'02_FLOW_ERP.json';flow=json.loads(p.read_text());by={n['id']:n for n in flow};main='90d38bdd832388fe';groups=[];assigned=set()
 def block(key,title,rows,top):
  group_id='tx_layout_'+key;members=[]
  for row,ids in enumerate(rows):
   for column,node_id in enumerate(ids):
    if not node_id:continue
    if node_id not in by:raise ValueError(node_id)
    n=by[node_id];n.update(x=260+column*420,y=top+60+row*80,g=group_id);members.append(node_id);assigned.add(node_id)
  if members:groups.append({'id':group_id,'type':'group','z':main,'name':title,'style':{'label':True,'stroke':'#94a3b8','fill':'#f1f5f9','fill-opacity':'0.35','color':'#334155'},'nodes':members,'x':40,'y':top,'w':max(1,max(len(r) for r in rows))*420+20,'h':len(rows)*80+40})
 block('startup','01 · Banco e migrações — inicialização',[
 ['9c7af1522d3d53d0','117bf49799c916b7','311d6a4ad3f85f5a','4e68ee5ee0fe8fda'],
 ['tx_wa_queue_init','tx_wa_queue_sql','tx_wa_queue_pg','tx_wa_queue_debug']],40)
 block('incoming','02 · WhatsApp — recebimento, ACK e avaliação',[
 ['ec5143ba58b99aaf','b00128680df52072','a611262597c0361e'],
 ['wa_unified_webhook_base',None,'18255dc331656c8c','bfeab7934a400964','6f2deed35dbd6de0'],
 [None,None,'tx_wa_survey_check','tx_wa_survey_rating_pg','tx_wa_survey_rating_notify'],
 ['b04d3389314914bb','970be56bfc764298']],300)
 block('queries','03 · WhatsApp — consultas e resposta HTTP',[
 ['217023cacd2c9619','c871c32cb8acb1f9','7c4f5b94cb6c05c4','5cdb91d978459db6','47d270a511e99a50'],
 ['a419f0584cbd2990','dd8c93d3ff525437']],720)
 block('sending','04 · WhatsApp — envio e confirmação',[
 ['tx_wa_send_in','tx_wa_send_validate','tx_wa_send_lookup','tx_wa_send_prepare'],
 [None,None,None,'tx_wa_evolution_http','tx_wa_check_send','tx_wa_sent_pg','tx_wa_sent_ok','tx_wa_send_response']],980)
 block('manage','05 · WhatsApp — fila, encerramento e pesquisa',[
 ['tx_wa_manage_in','tx_wa_manage_validate','tx_wa_manage_pg','tx_wa_manage_dispatch','tx_wa_manage_ok','tx_wa_manage_response'],
 [None,None,None,'tx_wa_survey_prepare','tx_wa_survey_http','tx_wa_survey_confirm','tx_wa_survey_save','tx_wa_survey_finish'],
 ['tx_wa_survey_error','tx_wa_survey_error_debug'],
 ['tx_wa_fail_catch','tx_wa_fail_route']],1240)
 block('contacts','06 · Contatos e anexos — leitura, gravação e download',[
 ['contact_get','contact_get_sql','contact_get_pg','contact_get_result','contact_response'],
 ['contact_post','contact_post_sql','contact_post_pg','contact_post_ok'],
 ['contact_attachment_get','contact_attachment_sql','contact_attachment_pg','contact_attachment_result'],
 ['contact_err','contact_err_fmt']],1660)
 block('notifications','07 · Dashboard — notificações compartilhadas',[
 ['tx_wa_live_notify_in','tx_wa_live_notify_send','tx_wa_live_notify_manage','357b10c709683e50']],2080)
 block('erp','08 · ERP autenticado — entrada, distribuição por módulo e resposta',[
 ['v11_http_get',None,'v11_inventory'],
 ['v11_http_post',None,'v11_costs'],
 ['v11_http_put',None,'v11_quotes'],
 ['v11_http_patch','v11_router','v11_production','v11_response'],
 ['v11_http_delete',None,'v11_dispatch'],
 [None,None,'v11_auth'],
 [None,None,'v11_dashboard'],
 [None,None,'v11_assistant']],2260)
 for n in flow:
  if n.get('z')==main and n['type']=='comment':n.update(x=480,y=2240);assigned.add(n['id'])
 missing=[n['id'] for n in flow if n.get('z')==main and n['type']!='group' and n['id'] not in assigned]
 if missing:raise ValueError('Nós sem organização: '+str(missing))
 for n in flow:
  if n.get('z')=='tx11_email':n.update(x=280 if n['type']=='inject' else 760,y=140)
 # Generated frontend chain already uses a numbered grid; only layout here is owned by this script.
 flow=[n for n in flow if not (n['type']=='group' and n['id'].startswith('tx_layout_'))]+groups
 p.write_text(json.dumps(flow,ensure_ascii=False,indent=2)+'\n');print('Organizados 8 blocos funcionais; código e ligações preservados.')
if __name__=='__main__':organize()
