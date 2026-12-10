import type { Child } from 'hono/jsx';
import { CATEGORIES, REGIONS, WEEKDAY_LABELS } from '../domain/types';

export type FormValues = Record<string, string | string[] | undefined>;

const SHRINK = `
document.addEventListener('change',function(e){
  var i=e.target;if(!i||i.name!=='image'||!i.files||!i.files[0])return;
  var f=i.files[0];if(!/^image\\/(jpeg|png|webp)$/.test(f.type))return;
  var img=new Image(),u=URL.createObjectURL(f);
  img.onload=function(){
    var m=1600,s=Math.min(1,m/Math.max(img.width,img.height));
    if(s===1&&f.size<=2*1024*1024){URL.revokeObjectURL(u);return;}
    var c=document.createElement('canvas');c.width=Math.round(img.width*s);c.height=Math.round(img.height*s);
    c.getContext('2d').drawImage(img,0,0,c.width,c.height);URL.revokeObjectURL(u);
    c.toBlob(function(b){if(!b)return;var n=f.name.replace(/\\.[^.]+$/,'')+'.jpg';
      var d=new DataTransfer();d.items.add(new File([b],n,{type:'image/jpeg'}));i.files=d.files;},'image/jpeg',0.85);
  };
  img.onerror=function(){URL.revokeObjectURL(u);};img.src=u;
});
`;

function val(v: FormValues, k: string): string {
  const x = v[k];
  return (Array.isArray(x) ? x[0] : x) ?? '';
}

function Field({ label, name, errors, children }: { label: string; name: string; errors: Record<string, string>; children: Child }) {
  return (
    <p>
      <label>{label}<br />{children}</label>
      {errors[name] ? <span class="err" style="color:#c00;display:block">{errors[name]}</span> : null}
    </p>
  );
}

export function EventForm(props: {
  values: FormValues; errors: Record<string, string>; action: string;
  mode: 'submit' | 'admin'; siteKey?: string; submitLabel?: string; existingImage?: string | null;
}) {
  const { values: v, errors, action, mode } = props;
  const weekdays = (Array.isArray(v.weekdays) ? v.weekdays : v.weekdays ? [v.weekdays] : []) as string[];
  const text = (name: string, label: string, type = 'text') => (
    <Field label={label} name={name} errors={errors}>
      <input type={type} name={name} value={val(v, name)} style="width:100%" />
    </Field>
  );
  return (
    <form method="post" action={action} enctype="multipart/form-data">
      {errors._form ? <p class="err" style="color:#c00">{errors._form}</p> : null}
      {text('title', '행사명')}
      {text('start_date', '시작일', 'date')}
      {text('end_date', '종료일 (하루 행사면 비워 두세요)', 'date')}
      <fieldset>
        <legend>반복 요일 (선택)</legend>
        {WEEKDAY_LABELS.map((l, i) => (
          <label style="margin-right:8px">
            <input type="checkbox" name="weekdays" value={String(i)} checked={weekdays.includes(String(i))} />{l}
          </label>
        ))}
      </fieldset>
      {text('time_text', '시간')}
      {text('place_name', '장소명')}
      {text('address', '주소')}
      <Field label="지역" name="region" errors={errors}>
        <select name="region">
          <option value="">선택</option>
          {REGIONS.map((r) => <option value={r} selected={val(v, 'region') === r}>{r}</option>)}
        </select>
      </Field>
      <Field label="분류" name="category" errors={errors}>
        <select name="category">
          <option value="">선택</option>
          {CATEGORIES.map((r) => <option value={r} selected={val(v, 'category') === r}>{r}</option>)}
        </select>
      </Field>
      {text('fee_text', '요금')}
      <Field label="설명" name="description" errors={errors}>
        <textarea name="description" rows={4} style="width:100%">{val(v, 'description')}</textarea>
      </Field>
      {text('link_url', '링크 (http:// 또는 https://)')}
      <Field label="사진 (JPG, PNG, WebP / 5MB 이하)" name="image" errors={errors}>
        <input type="file" name="image" accept="image/jpeg,image/png,image/webp" />
      </Field>
      {props.existingImage ? (
        <p><label><input type="checkbox" name="remove_image" value="1" />사진 삭제</label></p>
      ) : null}
      {text('submitter_contact', mode === 'submit' ? '연락처 (선택)' : '연락처')}
      {mode === 'submit' ? <p class="meta">연락처는 운영자만 볼 수 있어요.</p> : null}
      {mode === 'submit' ? (
        <>
          <div class="cf-turnstile" data-sitekey={props.siteKey ?? ''}></div>
          <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
          {errors.turnstile ? <p class="err" style="color:#c00">{errors.turnstile}</p> : null}
        </>
      ) : null}
      <p><button class="btn on" type="submit">{props.submitLabel ?? (mode === 'submit' ? '제보하기' : '저장')}</button></p>
      <script dangerouslySetInnerHTML={{ __html: SHRINK }} />
    </form>
  );
}
