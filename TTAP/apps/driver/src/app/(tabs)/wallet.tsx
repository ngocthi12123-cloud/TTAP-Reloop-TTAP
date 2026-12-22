import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, Image, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, ErrorText, Header, Row } from '../../components/ui';
import { isNetworkError, newId, veo } from '../../lib/api';
import { C, money } from '../../lib/config';

type Entry = {
  id:string; kind:string; ref:string; note:string; amount:number; at:string; balanceAfter:number;
  code:string|null; fare:number|null; discount:number|null; method:'cash'|'transfer'|null;
};
type WalletData = {
  balance:number; available:number; debt:number; count:number; simulated:boolean;
  bank:{ name:string; accountMasked:string }|null; banks:string[];
  entries:Entry[]; totals:{cash:number; fees:number; transfers:number; rewards:number};
};
type Intent = {id:string;amount:number;image:string;expiresAt:string;credited:boolean;ref:string};
type Panel = 'bank'|'deposit'|'qr'|'withdraw'|'detail'|null;
type SymbolName = keyof typeof Ionicons.glyphMap;
const kinds:Record<string,[string,SymbolName]>={
  fee:['Phí nền tảng','receipt-outline'], trip:['Thu nhập chuyển khoản','car-outline'],
  promo:['Bù mã giảm giá','pricetag-outline'], payout:['Thưởng ReLoop','battery-charging'],
  seed:['Số dư đầu kỳ','wallet-outline'], topup:['Nạp tiền qua QR','qr-code-outline'],
  withdraw:['Rút về ngân hàng','business-outline']
};
const path='/veo/driver/wallet';
const signed=(n:number)=>(n>0?'+':'')+money(n);
const date=(x:string)=>new Date(x).toLocaleString('vi-VN',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
const label=(e:Entry)=>kinds[e.kind]?.[0] ?? e.note;
const description=(e:Entry)=>e.code?'Chuyến '+e.code:e.kind==='topup'?'TTAP-NAP-'+e.ref.split(':')[1].slice(0,8).toUpperCase():e.kind==='withdraw'?e.note:'';
const icons:Record<string,SymbolName>={cash:'cash-outline',fees:'receipt-outline',transfers:'card-outline',rewards:'battery-charging'};
const names={cash:'Tiền mặt đã thu',fees:'Phí nền tảng',transfers:'Chuyển khoản về ví',rewards:'Thưởng ReLoop'};
const titles={bank:'Ngân hàng nhận tiền',deposit:'Nạp tiền qua QR',withdraw:'Rút về ngân hàng',detail:'Chi tiết giao dịch',qr:'Xác nhận nạp tiền'};

function Detail({entry:e}:{entry:Entry}){
  const income=Math.round((e.fare??0)*0.8);
  return <>
    <View style={s.middle}>
      <Text style={s.title}>{label(e)}</Text>
      <Text style={[s.big,{color:e.amount<0?C.red:C.green}]}>{signed(e.amount)}</Text>
      <Text style={s.hint}>{date(e.at)}</Text>
    </View>
    {e.note!==label(e)&&<Text style={s.text}>{e.note}</Text>}
    {e.kind==='topup'&&<Row label="Mã nạp" value={description(e)}/>}
    {e.code && e.fare!==null && <>
      <Row label="Mã chuyến" value={e.code}/>
      <Row label="Cước gốc" value={money(e.fare)}/>
      {!!e.discount && <Row label="Mã giảm giá" value={money(e.discount)}/>}
      <Row label={e.method==='cash'?'Đã thu tiền mặt':'Khách đã chuyển'} value={money(e.fare-(e.discount??0))}/>
      <Row label="Phí nền tảng · 20%" value={money(e.fare-income)}/>
      <Row label="Tài xế hưởng · 80%" value={money(income)} strong/>
      <Text style={s.hint}>{e.method==='cash'?'Bạn đã giữ tiền khách đưa. Ví ghi phí nền tảng và khoản bù mã giảm giá (nếu có) thành từng giao dịch.':'Thu nhập chuyển khoản đã trừ phí trước khi cộng vào ví.'}</Text>
    </>}
    <View style={s.line}/>
    <Row label="Số dư trước" value={money(e.balanceAfter-e.amount)}/>
    <Row label="Thay đổi trong ví" value={signed(e.amount)}/>
    <Row label="Số dư sau" value={money(e.balanceAfter)} strong/>
    <Text selectable style={s.hint}>Mã giao dịch · {e.id}</Text>
  </>;
}

export default function Wallet() {
  const insets=useSafeAreaInsets();
  const [w,setWallet]=useState<WalletData|null>(null);
  const [panel,setPanel]=useState<Panel>(null);
  const [item,setItem]=useState<Entry|null>(null);
  const [intent,setIntent]=useState<Intent|null>(null);
  const [amount,setAmount]=useState('');
  const [bank,setBank]=useState('');
  const [suffix,setSuffix]=useState('');
  const [err,setErr]=useState('');
  const [loadError,setLoadError]=useState('');
  const [message,setMessage]=useState('');
  const [busy,setBusy]=useState(false);
  const [refresh,setRefresh]=useState(false);
  const [uncertain,setUncertain]=useState(false);
  const [confirm,setConfirm]=useState(false);
  const limit=useRef(50);
  const rid=useRef('');
  const lock=useRef(false);
  const seq=useRef(0);
  const load=useCallback(async()=>{
    const index=++seq.current;
    setRefresh(true);
    try {
      const data=await veo<WalletData>('GET',path+'?limit='+limit.current);
      if (seq.current===index){setWallet(data);setLoadError('');}
    } catch(e:any){if(seq.current===index)setLoadError(e.message);}
    finally { if(seq.current===index)setRefresh(false); }
  },[]);
  useFocusEffect(useCallback(()=>{
    void load();
    return ()=>{seq.current++;};
  },[load]));
  function open(mode:Panel){
    if(lock.current)return;
    rid.current=newId();
    setBank(w?.bank?.name??''); setSuffix('');setIntent(null);setAmount('');
    setErr('');setMessage('');setConfirm(false);setUncertain(false);setPanel(mode);
  }
  function close(){
    if(lock.current)return;
    setPanel(null);
    if (uncertain) {setMessage('Kiểm tra lịch sử giao dịch trước khi thực hiện lại.');void load();}
  }
  async function run(task:()=>Promise<string|null>){
    if(lock.current)return;
    lock.current=true;setBusy(true);setErr('');
    try {
      const msg=await task();
      setUncertain(false);
      if(msg){setPanel(null);setMessage(msg);await load();}
    } catch(e:any){
      const retry=isNetworkError(e)||e.status>=500;
      setUncertain(retry);
      setErr(retry?'Chưa nhận được phản hồi. Bấm thử lại để kiểm tra cùng giao dịch.':e.message);
    } finally {lock.current=false;setBusy(false);}
  }
  if(!w)return <SafeAreaView style={s.page}><Header title="Ví tài xế" back={false}/><View style={[s.middle,{padding:24}]}>
    {loadError?<><ErrorText>{loadError}</ErrorText><Button title="Tải lại ví" onPress={load}/></>:<ActivityIndicator color={C.green}/>}
  </View></SafeAreaView>;
  const n=Number(amount)||0;
  const withdraw=panel==='withdraw';
  const canWithdraw=w.simulated&&!!w.bank&&w.available>=50000;
  const valid=withdraw?n>=50000&&n<=Math.min(w.available,50000000):n>=10000&&n<=5000000;
  function change(value:string){
    if(uncertain||lock.current)return;
    setAmount(value.replace(/[^0-9]/g,'').slice(0,8));setErr('');rid.current=newId();
  }
  function submitAmount(){
    if(!valid)return;
    if(withdraw&&!confirm){setConfirm(true);return;}
    const body={amount:n,requestId:rid.current};
    void run(async()=>{
      if(withdraw){
        const r=await veo<{message:string}>('POST',path+'/withdraw',body);
        return r.message;
      }
      const q=await veo<Intent>('POST',path+'/topups',body);
      if(q.credited)return 'Giao dịch đã được ghi nhận.';
      setIntent(q);setPanel('qr');return null;
    });
  }
  return <SafeAreaView style={s.page} edges={['top']}>
    <Header title="Ví tài xế" back={false} right={<Pressable accessibilityLabel="Làm mới ví" accessibilityRole="button" onPress={load} style={s.control}>
      <Ionicons name="refresh-outline" color={C.greenDark} size={22}/></Pressable>}/>
    <ScrollView contentContainerStyle={s.content} refreshControl={<RefreshControl refreshing={refresh} onRefresh={load}/>}>
      <View style={s.hero}>
        <View style={s.orb}/><View style={s.ring}/>
        <View style={s.row}><Text style={s.light}>Số dư khả dụng</Text><Text style={s.brand}>TTAP</Text></View>
        <Text style={[s.big,{color:C.white}]}>{money(w.available)}</Text>
        <View style={s.row}><Text style={s.light}>Phí nền tảng còn nợ</Text>
          <Text style={{color:w.debt?'#FFE19A':C.white,fontWeight:'700',fontSize:16}}>{money(w.debt)}</Text></View>
        {!!w.debt && <Text style={s.light}>Tiền nạp và các khoản ghi có sẽ bù phần phí còn nợ trước.</Text>}
        <View style={[s.row,{marginTop:10}]}>
          {w.simulated && <Button title="Nạp QR" variant="white" icon="qr-code-outline" style={{flex:1}} onPress={()=>open('deposit')}/>}
          <Button title="Rút tiền" variant="dark" icon="arrow-down-outline" style={{flex:1}} disabled={!canWithdraw} onPress={()=>open('withdraw')}/>
        </View>
        {!canWithdraw && <Text style={s.light}>{!w.simulated?'Chưa hỗ trợ rút tiền qua ngân hàng thật.':w.bank?'Rút từ 50.000đ khi đủ số dư.':'Liên kết ngân hàng để rút từ 50.000đ.'}</Text>}
      </View>
      {!!message&&<Text accessibilityRole="alert" style={s.success}>{message}</Text>}
      <ErrorText>{loadError}</ErrorText>
      <Pressable accessibilityRole="button" accessibilityLabel="Ngân hàng nhận tiền" disabled={!w.simulated} style={[s.card,s.row]} onPress={()=>open('bank')}>
        <View style={[s.symbol,{backgroundColor:C.greenSoft}]}><Ionicons name="business-outline" color={C.greenDark} size={19}/></View>
        <View style={{flex:1,gap:2}}><Text style={s.hint}>Ngân hàng nhận tiền</Text>
          <Text style={s.label}>{w.bank?w.bank.name+'  '+w.bank.accountMasked:'Chưa liên kết'}</Text></View>
        {w.simulated && <Text style={s.link}>{w.bank?'Thay đổi':'Liên kết'}</Text>}
      </Pressable>
      <View style={s.card}>
        <View style={s.row}><Text style={s.title}>Dòng tiền</Text><Text style={s.hint}>Từ khi mở ví</Text></View>
        <View style={s.grid}>
          {(['cash','fees','transfers','rewards'] as const).map(k=><View style={s.cell} key={k}>
            <View style={{flexDirection:'row',gap:5,alignItems:'center'}}><Ionicons name={icons[k]} size={15} color={k==='fees'?C.amber:C.green}/>
              <Text style={[s.hint,{flex:1}]}>{names[k]}</Text></View>
            <Text style={s.figure}>{money(w.totals[k])}</Text>
          </View>)}
        </View>
        <Text style={s.hint}>Bạn giữ tiền mặt khách trả. Với chuyến chuyển khoản, ví nhận 80% cước gốc khi hoàn thành. Tổng phí gồm cả hai hình thức.</Text>
      </View>
      <Text style={[s.title,{marginTop:5}]}>Lịch sử giao dịch</Text>
      <View style={[s.card,{paddingVertical:2,gap:0}]}>
        {w.entries.map((e,i)=><Pressable key={e.id} accessibilityRole="button" accessibilityLabel={'Chi tiết '+e.note} onPress={()=>{setItem(e);open('detail');}} style={({pressed})=>[s.row,s.entry,i>0&&s.top,pressed&&{opacity:0.6}]}>
          <View style={[s.symbol,{backgroundColor:e.amount>=0?C.greenSoft:C.redSoft}]}><Ionicons name={kinds[e.kind]?.[1]??'receipt-outline'} size={18} color={e.amount>=0?C.green:C.red}/></View>
          <View style={{flex:1,gap:3}}><Text style={s.label}>{label(e)}</Text>
            {!!description(e)&&<Text style={s.hint}>{description(e)}</Text>}<Text style={s.hint}>{date(e.at)}</Text></View>
          <Text style={[s.label,{color:e.amount>=0?C.greenDark:C.red}]}>{signed(e.amount)}</Text>
          <Ionicons name="chevron-forward" size={14} color={C.muted}/>
        </Pressable>)}
        {!w.count&&<Text style={[s.hint,{paddingVertical:18}]}>Chưa có giao dịch.</Text>}
        {w.count>w.entries.length&&w.entries.length<500&&<Button title="Xem thêm" variant="ghost" disabled={refresh} onPress={()=>{limit.current=Math.min(w.entries.length+50,500);void load();}}/>}
      </View>
    </ScrollView>
    <Modal visible={!!panel} transparent animationType="slide" onRequestClose={close}>
      <KeyboardAvoidingView behavior={Platform.OS==='ios'?'padding':undefined} style={s.scrim}>
        <View style={[s.sheet,{paddingBottom:16+insets.bottom}]} accessibilityViewIsModal>
          <View style={s.row}><Text style={s.title}>{panel?titles[panel]:''}</Text>
            <Pressable disabled={busy} onPress={close} accessibilityRole="button" accessibilityLabel="Đóng" style={s.control}><Ionicons name="close" color={C.ink} size={23}/></Pressable></View>
          <ScrollView key={panel??'none'} keyboardShouldPersistTaps="handled" contentContainerStyle={{gap:14,paddingBottom:4}}>
            {panel==='detail'&&item&&<Detail entry={item}/>}
            {panel==='bank'&&<>
              <Text style={s.text}>Liên kết thử nghiệm. Chọn ngân hàng và nhập 4 số cuối của tài khoản mẫu. Không nhập mật khẩu hay OTP.</Text>
              <View style={s.chips}>{w.banks.map(b=><Pressable key={b} accessibilityRole="button" disabled={busy} onPress={()=>setBank(b)} style={[s.chip,bank===b&&s.chosen]}>
                <Text style={[s.label,bank===b&&{color:C.white}]}>{b}</Text></Pressable>)}</View>
              <TextInput style={s.input} placeholder="4 số cuối" placeholderTextColor={C.subtle} accessibilityLabel="4 số cuối" keyboardType="number-pad" maxLength={4} value={suffix} editable={!busy} onChangeText={x=>setSuffix(x.replace(/[^0-9]/g,''))}/>
              <Button title="Xác nhận liên kết" disabled={!bank||suffix.length!==4} loading={busy} onPress={()=>run(async()=>{
                await veo('PATCH',path+'/bank',{bank,suffix});return 'Đã liên kết '+bank+' •••• '+suffix+'.';
              })}/>
            </>}
            {(withdraw||panel==='deposit')&&<>
              <Text style={s.text}>{withdraw?'Rút về '+w.bank?.name+' '+w.bank?.accountMasked+' · Tối thiểu 50.000đ.':'Nạp từ 10.000đ đến 5.000.000đ mỗi lần.'} Giao dịch mô phỏng, không chuyển tiền thật.</Text>
              {!confirm?<><TextInput accessibilityLabel="Số tiền" style={s.input} placeholder="Nhập số tiền (đ)" placeholderTextColor={C.subtle} keyboardType="number-pad" value={n?n.toLocaleString('vi-VN'):''} editable={!busy&&!uncertain} onChangeText={change}/>
                <View style={s.chips}>{[50000,100000,200000,500000].map(v=><Pressable accessibilityRole="button" key={v} onPress={()=>change(String(v))} style={[s.chip,n===v&&s.chosen]}>
                  <Text style={[s.label,n===v&&{color:C.white}]}>{money(v)}</Text></Pressable>)}
                  {withdraw&&<Pressable style={s.chip} onPress={()=>change(String(w.available))}><Text style={s.link}>Tất cả</Text></Pressable>}
                </View></>:<Row label="Xác nhận rút" value={money(n)} strong/>}
              {n>0&&!valid&&<Text style={{color:C.red}}>Số tiền vượt hạn mức hoặc chưa đủ điều kiện.</Text>}
              {valid&&<Row label="Khả dụng sau giao dịch" value={money(Math.max(0,w.balance+(withdraw?-n:n)))}/>}
              <Button title={uncertain?'Thử lại':withdraw?(confirm?'Xác nhận rút':'Tiếp tục'):'Tạo mã QR'} disabled={!valid} loading={busy} onPress={submitAmount}/>
            </>}
            {panel==='qr'&&intent&&<>
              <View style={s.middle}>
                <Text style={s.big}>{money(intent.amount)}</Text>
                <Image source={{uri:intent.image}} accessibilityLabel="Mã QR nạp tiền TTAP" style={{height:216,width:216}}/>
                <Text selectable style={s.label}>{intent.ref}</Text>
                <Text style={s.hint}>Hết hạn lúc {date(intent.expiresAt)}</Text>
              </View>
              <Text style={s.text}>Mã thử nghiệm của TTAP. Bấm xác nhận để mô phỏng tiền vào ví. Không dùng app ngân hàng để chuyển tiền.</Text>
              <Button title={uncertain?'Thử lại':'Xác nhận nạp'} loading={busy} onPress={()=>run(async()=>{
                const r=await veo<{amount:number;duplicate:boolean}>('POST',path+'/topups/'+intent.id+'/confirm');
                return r.duplicate?'Giao dịch này đã ghi có trước đó.':'Đã nạp '+money(r.amount)+' vào ví.';
              })}/>
              <Button title="Tạo mã khác" variant="ghost" disabled={busy||uncertain} onPress={()=>open('deposit')}/>
            </>}
            <ErrorText>{err}</ErrorText>
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  </SafeAreaView>;
}

const s=StyleSheet.create({
  page:{flex:1,backgroundColor:C.bg},
  content:{padding:16,gap:12,paddingBottom:28},
  hero:{backgroundColor:C.greenDark,borderRadius:22,padding:18,gap:8,overflow:'hidden'},
  orb:{position:'absolute',width:228,height:228,borderRadius:114,right:-58,top:-122,backgroundColor:'#116F54'},
  ring:{position:'absolute',width:152,height:152,borderRadius:76,right:-43,top:-81,borderWidth:1,borderColor:'#38916D'},
  row:{flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8},
  light:{fontSize:13,color:'#DBF6EB',lineHeight:19},
  brand:{fontSize:16,fontWeight:'900',letterSpacing:1.2,color:C.white},
  big:{fontSize:34,fontWeight:'800',letterSpacing:-1,color:C.ink,fontVariant:['tabular-nums']},
  card:{padding:15,gap:12,backgroundColor:C.white,borderRadius:18,borderWidth:1,borderColor:'#E4ECE7'},
  hint:{fontSize:12,lineHeight:17,color:C.muted},
  title:{fontSize:18,fontWeight:'800',color:C.ink},
  label:{fontSize:14,fontWeight:'700',color:C.ink},
  link:{fontSize:14,fontWeight:'700',color:C.green},
  grid:{flexDirection:'row',flexWrap:'wrap',rowGap:15,paddingVertical:4},
  cell:{width:'50%',gap:4,paddingRight:5},
  figure:{color:C.ink,fontSize:17,fontWeight:'800',fontVariant:['tabular-nums']},
  symbol:{width:34,height:34,alignItems:'center',justifyContent:'center',borderRadius:13},
  entry:{paddingVertical:14},top:{borderTopWidth:1,borderColor:C.line},
  line:{height:1,backgroundColor:C.line},
  success:{fontSize:14,fontWeight:'600',color:C.greenDark,lineHeight:20,padding:12,borderRadius:12,backgroundColor:C.greenSoft},
  text:{fontSize:14,lineHeight:21,color:C.muted},
  middle:{alignItems:'center',gap:8},
  control:{width:40,height:40,alignItems:'center',justifyContent:'center'},
  scrim:{flex:1,justifyContent:'flex-end',backgroundColor:'rgba(7,29,21,0.45)'},
  sheet:{backgroundColor:C.white,borderTopLeftRadius:26,borderTopRightRadius:26,paddingHorizontal:20,paddingTop:10,gap:12,maxHeight:'90%'},
  input:{borderWidth:1,borderColor:C.line,borderRadius:14,padding:14,color:C.ink,fontSize:19,fontWeight:'600'},
  chips:{flexDirection:'row',flexWrap:'wrap',gap:8},
  chip:{borderRadius:14,paddingVertical:12,paddingHorizontal:14,backgroundColor:C.greenBg},
  chosen:{backgroundColor:C.green}
});
