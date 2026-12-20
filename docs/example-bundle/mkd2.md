## Model

Use unit diffusivity on $0<x<1$ with zero boundary values and initial condition $u(x,0)=\sin(\pi x)$.

$$
\partial_t u=\partial_{xx}u,\qquad u(0,t)=u(1,t)=0.
$$

## Solution

Substituting $u(x,t)=A(t)\sin(\pi x)$ gives $A'=-\pi^2 A$ and $A(0)=1$. Hence

$$
u(x,t)=e^{-\pi^2 t}\sin(\pi x).
$$

![Exact solutions at four times](profiles.png)

At $x=1/2$, solving $e^{-\pi^2 t}=1/2$ gives $t=\ln(2)/\pi^2$.

## Reproduce the peak

```python
from math import exp, pi
for t in (0, 0.06, 0.12, 0.18):
    print(t, exp(-pi**2*t))
```

```cpp
#include <cmath>
double peak(double t) {
    const double pi = std::acos(-1.0);
    return std::exp(-pi*pi*t);
}
```
