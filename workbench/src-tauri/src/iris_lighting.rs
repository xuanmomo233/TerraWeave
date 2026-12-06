// Java 1.20.1 LightTexture and Iris shader inputs. The saved-world renderer has
// no player effects or lightning timers, and uses the client's default gamma.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct LegacyLightmap {
    pub daylight: f32,
    pub rain: f32,
    pub thunder: f32,
    pub night_vision: bool,
    pub torch_flicker: f32,
}

fn mix(from: f32, to: f32, amount: f32) -> f32 { from + (to - from) * amount }

impl LegacyLightmap {
    pub fn rgba(self) -> [u8; 16 * 16 * 4] {
        let sky_darken = ((2. * self.daylight - 0.2).clamp(0., 1.)
            * (1. - self.rain * 5. / 16.) * (1. - self.thunder * 5. / 16.)) * 0.8 + 0.2;
        let sky_scale = mix(0.05, 1., sky_darken);
        let sky_color = [mix(sky_darken, 1., 0.35), mix(sky_darken, 1., 0.35), 1.];
        let level = |level: usize| { let t = level as f32 / 15.; t / (4. - 3. * t) };
        let mut pixels = [255; 16 * 16 * 4];
        for sky in 0..16 {
            let sky_light = level(sky) * sky_scale;
            for block in 0..16 {
                let block_light = level(block) * (1.5 + self.torch_flicker);
                let warm = [block_light, block_light * ((block_light * 0.6 + 0.4) * 0.6 + 0.4),
                    block_light * (block_light * block_light * 0.6 + 0.4)];
                let mut rgb = std::array::from_fn::<_, 3, _>(|i| mix(warm[i] + sky_light * sky_color[i], 0.75, 0.04));
                let peak = rgb.into_iter().fold(0., f32::max);
                if self.night_vision && peak > 0. && peak < 1. { rgb = rgb.map(|value| value / peak); }
                let offset = (sky * 16 + block) * 4;
                for (channel, value) in rgb.into_iter().enumerate() {
                    let value = value.clamp(0., 1.);
                    let gamma = 1. - (1. - value).powi(4);
                    pixels[offset + channel] = (mix(mix(value, gamma, 0.5), 0.75, 0.04).clamp(0., 1.) * 255.) as u8;
                }
            }
        }
        pixels
    }
}

#[derive(Clone, Copy)]
pub struct TorchFlicker {
    tick: u64,
    seed: u64,
    value: f32,
}
impl Default for TorchFlicker {
    fn default() -> Self { Self { tick:0, seed:0x74_65_72_72_61_57, value:0. } }
}
impl TorchFlicker {
    const MULTIPLIER:u64=0x5deece66d;
    const MASK:u64=(1<<48)-1;
    fn random(&mut self) -> f64 {
        let mut next = |bits| {
            self.seed = self.seed.wrapping_mul(Self::MULTIPLIER).wrapping_add(11) & Self::MASK;
            self.seed >> (48-bits)
        };
        ((next(26) << 27) + next(27)) as f64 / (1_u64<<53) as f64
    }
    fn skip(&mut self,mut count:u64) {
        let (mut m,mut c)=(Self::MULTIPLIER,11_u64);
        while count!=0 {
            if count&1!=0 {self.seed=self.seed.wrapping_mul(m).wrapping_add(c)&Self::MASK;}
            c=c.wrapping_mul(m.wrapping_add(1))&Self::MASK;
            m=m.wrapping_mul(m)&Self::MASK;
            count>>=1;
        }
    }
    pub fn at(&mut self, seconds:f32) -> f32 {
        let tick=(seconds.max(0.)*20.).floor() as u64;
        if tick<self.tick||tick.saturating_sub(self.tick)>256 {
            *self=Self::default();
            self.tick=tick.saturating_sub(256);
            self.skip(self.tick.saturating_mul(8));
        }
        while self.tick<tick {
            let change=((self.random()-self.random())*self.random()*self.random()*0.1) as f32;
            self.value=(self.value+change)*0.9;
            self.tick+=1;
        }
        self.value
    }
}

pub fn smooth(previous: f32, target: f32, dt_seconds: f32, half_life_ticks: f32) -> f32 {
    if half_life_ticks <= 0. { return target; }
    mix(target, previous, (-20. * dt_seconds.max(0.) / half_life_ticks).exp2())
}

#[derive(Clone, Copy)]
pub struct ShaderLighting {
    time: f32,
    pub eye: [f32; 2],
    pub rain: f32,
    pub thunder: f32,
    pub wetness: f32,
}

impl ShaderLighting {
    pub fn frame(previous: Option<Self>, time: f32, eye: [i32; 2], rain: f32, thunder: f32,
        eye_half_life: f32, wetness_half_life: f32, dryness_half_life: f32) -> Self {
        let eye = eye.map(|channel| channel as f32);
        let Some(old) = previous.filter(|frame| frame.time <= time) else {
            return Self { time, eye, rain, thunder, wetness:rain };
        };
        let dt = time - old.time;
        let wetness = smooth(old.wetness, rain, dt, if rain > old.wetness { wetness_half_life } else { dryness_half_life });
        Self { time, eye:std::array::from_fn(|axis| smooth(old.eye[axis], eye[axis], dt, eye_half_life)), rain, thunder, wetness }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lightmap_tracks_daylight_night_vision_and_block_sky_texture_axes() {
        let night = LegacyLightmap { daylight:-1., rain:0., thunder:0., night_vision:false, torch_flicker:0. };
        let dark = night.rgba();
        let day = LegacyLightmap { daylight:1., ..night }.rgba();
        let vision = LegacyLightmap { night_vision:true, ..night }.rgba();
        assert_eq!(&dark[..4], &[25, 25, 25, 255]);
        assert_eq!(&vision[..4], &[252, 252, 252, 255]);
        assert!(day[(15 * 16) * 4] > dark[(15 * 16) * 4]);
        assert!(dark[2 * 4] > dark[2 * 4 + 2]);
    }
    #[test]
    fn torch_flicker_changes_on_twenty_hz_ticks_and_is_repeatable_when_seeking() {
        let mut torch=TorchFlicker::default();
        assert_eq!(torch.at(0.01),0.);
        let first=torch.at(0.05);
        assert_ne!(first,0.);
        assert_eq!(torch.at(0.09),first);
        assert_ne!(torch.at(0.10),first);
        assert_eq!(torch.at(0.05),first);
    }

    #[test]
    fn light_responds_over_the_configured_half_life() {
        assert_eq!(smooth(0., 240., 0.5, 10.), 120.);
        assert_eq!(smooth(240., 0., 0.25, 5.), 120.);
        let starting = ShaderLighting::frame(None, 0., [0, 240], 0., 0., 10., 600., 200.);
        let changed = ShaderLighting::frame(Some(starting), 0.5, [240, 0], 1., 1., 10., 600., 200.);
        assert_eq!(changed.eye, [120., 120.]);
        assert!(changed.rain > changed.wetness && changed.wetness > 0.);
    }
}
