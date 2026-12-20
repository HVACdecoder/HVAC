# Mars (RectorSeal) draft inducer blowers + Fasco specific-purpose blowers as listed in Mars catalog pages.
import json, re, os
DI = 'mars_di'; M20 = 'mars_m20'; F11='mars_f11'; F12='mars_f12'; F16='mars_f16'
SRC = {DI:'https://rectorseal.bynder.com/m/943f92ce36c308ec/original/draft_inducers_new-pdf.pdf',
       M20:'https://rectorseal.bynder.com/m/0aed41bfea5b04de/original/M-20-pdf.pdf',
       F11:'https://rectorseal.bynder.com/m/34525e8463a4705e/original/F-11-pdf.pdf',
       F12:'https://rectorseal.bynder.com/m/fc1539507f282332/original/F-12-pdf.pdf',
       F16:'https://rectorseal.bynder.com/m/0b984b0b529c9908/original/F-16-pdf.pdf'}
BR = ['Heil Quaker','Industry No.','Johnstone','AllTemp','Amana','Goodman','Rotom','Fasco','Emerson','Packard','ICP','Jakel','Dayton','Nidec',
      'Carrier','Century','Daikin','Trane','Nordyne','Lennox','Rheem Ruud','Rheem','York','Intercity Products']
def xref(txt, default):
    out=[]; b=default
    for tok in re.split(r'[,;]', txt):
        tok=tok.strip()
        for name in BR:
            if tok.startswith(name+' '): b=name; tok=tok[len(name):].strip(); break
        tok=re.sub(r'\s+',' ',tok)
        if tok and re.search(r'\d',tok): out.append((tok,b))
    return out
rows=[]
def mars(no, oemb, oem, appl, spec, cross, src=DI):
    note=f'Mars draft inducer blower assembly ({appl}; {spec})'
    rows.append({'oem':[oem],'oemBrand':oemb,'part':'inducer motor','brand':'Mars','upart':str(no),'note':note,'src':src})
    for p,b in xref(cross, oemb):
        bb={'Rheem Ruud':'Rheem','Heil Quaker':'ICP','Intercity Products':'ICP','Industry No.':'Industry'}.get(b,b)
        rows.append({'oem':[p],'oemBrand':bb,'part':'inducer motor','brand':'Mars','upart':str(no),'note':note,'src':src})
mars(10539,'Trane','D675705P01','80+ furnace','1/34 HP, 208/230V, 0.24A, 3345 RPM, 2 MFD/370V cap incl.','Trane BLW01369')
mars(10541,'Trane','D675705P02','80+ furnace','1/34 HP, 208/230V, 0.24A, 3290 RPM, 2 MFD/370V cap incl.','Trane BLW01370')
mars(10543,'Trane','D675705P03','80+ furnace','1/34 HP, 208/230V, 0.24A, 3075 RPM, 2 MFD/370V cap incl.','Trane BLW01371')
mars(10544,'Trane','D675705P04','80+ furnace','1/34 HP, 208/230V, 0.24A, 3055 RPM, 2 MFD/370V cap incl.','Trane BLW01372')
mars(10537,'Nordyne','1016401','90+ furnace','1/25 HP, 115V, 0.54A, 3300/2400 RPM, 6 MFD/250V cap incl.','Nordyne 1003442')
mars(10535,'Goodman','0131M00781P','80+ furnace','1/38 HP, 115V, 0.43A, 3000 RPM, 6 MFD/250V cap incl.','Daikin S80-741, 0131M00781PS, 0131M00003PS')
mars(10545,'Goodman','0171M00001S','90+ furnace','1/25 HP, 120V, 1.93A, 3000 RPM','Amana B4059000, Goodman 017100000S, 0171M00000, 0171M00000S, 22307501, Rotom FB-RFB501, Fasco 7002-3036, 70582108, Emerson 3105, Packard 66071')
mars(10546,'Goodman','0131M00002P','80+ furnace','1/50 HP, 115V, 1.2A, 3000 RPM','Goodman 0131M00002P, 0131M00002S, 0131M0000PSP, Fasco 7058-1407, B4059001, B4059003, 10553, Rotom FB-RFB276, RFB276, Johnstone S89-811, Packard 66002')
mars(10547,'Goodman','B1859005','80+ furnace','1/30 HP, 115V, 1.6A, 3000 RPM','Fasco 70022307, 70022771, 70023219, 7058-0229, Emerson 2569, 3106, F33JCS-3655, AllTemp FB-RFB859, Goodman 4MH09, 7002-2307, 7002-2771, 7002-3219, 7058-0229, B1859005, B1859005S, B40590-35, J238-11128, J238112-11128, R7-RFB185, Industry No. 3105, Jakel J238-11128, J238-112-11128, J238-112-11195, Rotom FBRFB185, FBRFB595, RFB185, RFB595, Nidec N157, Packard 66005')
mars(10548,'Carrier','1014338','80+ furnace','1/20 HP, 115V, 2.38A, 2900 RPM','Carrier 1013188, ICP 119225-00, 330701-701, 330701701, 329148-701, 329148701, 1172823, 1014338, 1014338A, 1014338FA, HQ1014338FA, 1013915, Jakel 119255-00, 119394-00, 10706, 1012002, 1013388A, 3115, 341449, NXJ1124J-27, Fasco 7058-1404, 70581404, 7021-10928, 7058-1023, 70581023, 7058-1124, Dayton 45KC27, Fasco A985, Rotom FB-RFB330, Packard 66338')
mars(10549,'Carrier','1013833','80+ furnace','1/50 HP, 115V, 1.6A, 3000 RPM','Fasco A172, 7002-2633, 7002-2792, 7021-9701, 702110275, 70217700, 70218735, A051, 70218736, 70219477, 70219335, 70219499, 70219918, 7058-1037, Emerson 3111, Heil Quaker 7021-9701, ICP 1010238, 1010238P, 1010324, 1010975, 1010975P, 1013833, 7021-8736, 7021-9335, 7021-9701, J238-1393, 1708-607P, 1708607, 4MH28, 7002-2792, 7021-8735, Jakel J238-1393, Rotom FB-RFB383, FB-RFB833, R7-RFB134, Nidec N172, Packard 66833')
mars(10554,'Carrier','1011350','80+ furnace','1/25 HP, 115V, 0.92A, 3350 RPM, 5 MFD/250V cap incl.','Fasco 7062-4578, 7062-4785, 7062-4832, A170, A173, ICP 1000814, 1001371, 1001609, 1002543, 1007360, 1011350, 1150474, HQ1011350, Nidec N173, Packard 66350')
mars(10557,'Carrier','1179081','80+ furnace','1/12 HP, 115V, 1.02A, 3300 RPM, 3 MFD/350V cap incl.','Carrier 320725756, AllTemp FB-RFB756, Rotom FB-RFB756, Packard 66756')
mars(10559,'Carrier','1171314','80+ furnace','1/16 HP, 208/230V, 0.47A, 3450 RPM, 4 MFD/450V cap incl.','Century 48SS400380, 48SS400606, 50DK406815, JF1H092N, HC30GB232, Carrier 1171314, 48SS400380, 48SS400606, 50DK406181, 50DK406815, HC30GB232, Packard 66815')
mars(10560,'Carrier','50DK406816','80+ furnace','1/16 HP, 400/460V, 0.20/0.26A, 2875/3450 RPM, 4 MFD/450V cap incl.','Fasco JF1H143N, D1184 (motor only)')
mars(10561,'Carrier','HC21ZE117','80+ furnace','1/25 HP, 115V, 1.8A, 3300 RPM','Carrier HC21ZE117, Packard 65569')
mars(10566,'Carrier','HC27Q118','80+ furnace','1/4 HP, 115V, 0.38A, 3030 RPM, 5 MFD/370V cap incl.','',M20)
mars(10704,'Carrier','HC21ZE117','80+ furnace','1/22 HP, 115V, 1.9A','',M20)
mars(10709,'Carrier','HC24HE230','80+ furnace','1/40 HP, 208/230V, 1.0A','',M20)
mars(10556,'Nordyne','622567','80+ furnace','1/33 HP, 115V, 0.43A, 3000 RPM, 4 MFD/250V cap incl.','',M20)
mars(10558,'Nordyne','622302','90+ furnace','1/31 HP, 115V, 0.46A, 3300 RPM, 6 MFD/250V cap incl.','',M20)
mars(10550,'Goodman','0131G00007','80+ furnace','1/50 HP, 230V, 0.24A, 3000 RPM, 2 MFD/370V cap incl.','',M20)
mars(10551,'Goodman','0131G00009','80+ furnace','1/32 HP, 230V, 0.24A, 3000 RPM, 2 MFD/370V cap incl.','',M20)
mars(10552,'Goodman','0131M00121','80+ furnace','1/50 HP, 230V, 0.22A, 3000 RPM, 2 MFD/370V cap incl.','',M20)
mars(10553,'Goodman','0131M00002P','80+ furnace','1/50 HP, 115V, 0.40A, 3000 RPM, 6 MFD/250V cap incl.','',M20)
mars(10555,'Goodman','0271F00126','90+ furnace','1/32 HP, 115V, 0.46A, 3150/2950 RPM, 6 MFD/250V cap incl.','',M20)
mars(10563,'Trane','D965130P01','80+ furnace','1/39 HP, 230V, 0.22A, 2800/1500 RPM, 2 MFD/370V cap incl.','',M20)
mars(10564,'Trane','D965129P01','80+ furnace','1/39 HP, 230V, 0.22A, 2800/1500 RPM, 2 MFD/370V cap incl.','',M20)
mars(10565,'Trane','D965128P01','80+ furnace','1/34 HP, 230V, 0.24A, 3000 RPM, 2 MFD/370V cap incl.','',M20)
def fasco(model, oemb, oems, spec, src, pt='inducer motor'):
    rows.append({'oem':oems,'oemBrand':oemb,'part':pt,'brand':'Fasco','upart':model,'note':f'Fasco specific-purpose blower as listed in Mars catalog ({spec})','src':src})
fasco('A135','Lennox',['7021-8812','7021-8819'],'SP, 120V, 1 spd, 0.7A',F11)
fasco('A163','Lennox',['7021-9450'],'SP, 115V, 1 spd, 1.8A',F11)
fasco('A200','Lennox',['7002-2975'],'SP, 115V, 1 spd, 1.95A',F11)
fasco('A206','Lennox',['7021-8473','7021-8983'],'SP, 115V, 1 spd, 1.5A',F11)
fasco('A324','Lennox',['7062-1909','28G6601','7062-1794'],'PSC, 230V, 1 spd, 0.44A',F11)
fasco('A079','Rheem',['74-70-21496-03-01','74-70-21504-03-04'],'SP, 115V, 1 spd, 1.1A',F11)
fasco('A079','Goodman',['B1859000','7021-6804','JA1M106','JA1M137'],'SP, 115V, 1 spd, 1.1A',F11)
fasco('A079','Trane',['B1W24','WG94X167'],'SP, 115V, 1 spd, 1.1A',F11)
fasco('A136','Rheem',['7062-3861'],'PSC, 115V, 1 spd, 0.75A',F11)
fasco('A139','Rheem',['7021-7577'],'SP, 115V, 1 spd, 0.95A',F11)
fasco('A247','Rheem',['7062-5519S'],'PSC, 115V, 2 spd, 0.95A',F11)
fasco('A197','Trane',['7092-0238S','7092-0238'],'3-phase, 33-110V, variable',F11)
fasco('A276','Trane',['7021-9011'],'SP, 115V, 1 spd, 1A',F12)
fasco('A165','York',['7062-3958'],'PSC, 115V, 1 spd, 0.7A',F12)
fasco('A224','York',['7062-5048','024-27654-000','7062-4743'],'SP, 115V, 2 spd, 0.8A',F12)
fasco('A225','York',['7021-11577','17503','7021-11577S','7021-11830','024-34558-000'],'SP, 115V, 1 spd, 2.25A',F12)
fasco('A228','York',['7002-3285','024-31957-000','7002-2941'],'SP, 115V, 1 spd, 2A',F12)
fasco('A171','ICP',['7062-4783','1011412'],'PSC, 3.3" dia, 1/25 HP, 115V, 3450 RPM, CCW, ball',F16)
fasco('A172','ICP',['7002-2792','1010975P'],'SP, 1/35 HP, 115V, 3000 RPM, CW, ball',F16)
fasco('A173','ICP',['7062-4578','1011350'],'PSC, 3.3" dia, 1/18 HP, 115V, 3450 RPM, CCW, ball',F16)
fasco('D1071','ICP',['HQ1052662EM','48HXCLW-1562'],'PSC 5" dia, 1/6 HP, 208-230V, 1100 RPM, 1 spd, REV, 1/2 x 2-1/8 shaft',F16,'blower motor')
fasco('D1059','ICP',['5KCP29DK8384S','S89208'],'PSC 5" dia, 1/6 HP, 115-127V, 1450 RPM, 3 spd, DS, 5 MFD/370V cap',F16,'blower motor')
json.dump({'sources':SRC,'rows':rows},open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'rows_mars.json'),'w'),indent=0)
print(len(rows))
